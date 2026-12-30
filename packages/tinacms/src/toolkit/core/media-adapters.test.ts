import { CloudinaryMediaStore } from '../../../../next-tinacms-cloudinary/src/cloudinary-media-store';
import { AzureMediaStore } from '../../../../next-tinacms-azure/src/azure-media-store';
import { DOSMediaStore } from '../../../../next-tinacms-dos/src/dos-media-store';
import { S3MediaStore } from '../../../../next-tinacms-s3/src/s3-media-store';
import { announceNewNames } from '../components/media/utils';
import { EventBus } from './event';
import { MediaManager } from './media';

const listing = { items: [{ type: 'file', filename: 'photo.jpg' }] };

const s3 = () => {
  const store = new S3MediaStore();
  let key = '';
  store.fetchFunction = async (input) => {
    const url = new URL(String(input), 'http://localhost');
    if (!url.pathname.endsWith('/upload_url')) return Response.json(listing);
    key = url.searchParams.get('key')!;
    return Response.json({
      signedUrl: 'https://s3.test',
      src: `https://cdn.test/${key}`,
    });
  };
  vi.stubGlobal('fetch', async () => new Response());
  return { store, sent: () => key.split('/').pop() };
};

const posting = (store: AzureMediaStore | DOSMediaStore) => {
  let name = '';
  store.fetchFunction = async (_input, init) => {
    if (init?.method !== 'POST') return Response.json(listing);
    name = String((init.body as FormData).get('filename'));
    // Azure sends `url` and `name`, DigitalOcean a whole media item.
    return Response.json({ type: 'file', filename: name, name, url: name });
  };
  return { store, sent: () => name };
};

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ['S3', s3],
  ['Azure', () => posting(new AzureMediaStore())],
  ['DigitalOcean', () => posting(new DOSMediaStore())],
])('the %s store behind the manager', (_, build) => {
  it.each([
    ['/', ''],
    ['/a', 'a'],
    ['a', 'a'],
  ])(
    'saves a taken photo.jpg in "%s" under a number',
    async (directory, folder) => {
      const { store, sent } = build();
      const list = vi.spyOn(store, 'list');
      const info = vi.fn();
      const file = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });

      const saved = await new MediaManager(store, new EventBus()).persist([
        { directory, file },
      ]);
      announceNewNames({ info, error: vi.fn() }, [file], saved);

      expect(list.mock.calls[0][0].directory).toBe(folder);
      expect(sent()).toBe('photo-1.jpg');
      expect(saved[0].filename).toBe('photo-1.jpg');
      expect(info).toHaveBeenCalledWith(
        '"photo.jpg" was saved under a new name: "photo-1.jpg".',
        10000
      );
    },
    10_000
  );
});

describe('the Cloudinary store behind the manager', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** `held` is each folder's listing pages; uploads are answered as the handler does. */
  const cloudinary = (
    held: Record<string, string[][]>,
    { refused = '', ids = {} as Record<string, string>, failPage = -1 } = {}
  ) => {
    const store = new CloudinaryMediaStore();
    const sent: string[] = [];
    store.fetchFunction = async (input, init) => {
      if (init?.method !== 'POST') {
        const { searchParams } = new URL(String(input), 'http://localhost');
        const pages = held[searchParams.get('directory') ?? ''] ?? [[]];
        const page = Number(searchParams.get('offset') ?? 0);
        if (page === failPage) {
          return Response.json({ e: 'offline' }, { status: 500 });
        }
        return Response.json({
          items: pages[page].map((filename) => ({ type: 'file', filename })),
          offset: page + 1 < pages.length ? String(page + 1) : undefined,
        });
      }
      const name = String((init.body as FormData).get('filename'));
      if (name === refused) {
        return Response.json({ message: 'Too large' }, { status: 400 });
      }
      sent.push(name);
      const id =
        ids[name] ??
        (name.endsWith('.csv') ? name : name.replace(/\.[^.]+$/, ''));
      return Response.json({ public_id: `R_D/${id}`, secure_url: id });
    };
    return { store, sent };
  };

  const drop = async (
    store: CloudinaryMediaStore,
    names: string[],
    directory = ''
  ) => {
    const info = vi.fn();
    const error = vi.fn();
    const files = names.map((name) => new File(['x'], name));
    const done = new MediaManager(store, new EventBus())
      .persist(files.map((file) => ({ directory, file })))
      .then(
        (saved) => announceNewNames({ info, error }, files, saved),
        (failure: Error) => failure
      );
    await vi.runAllTimersAsync();
    const failure = await done;
    return { failure, messages: [...info.mock.calls, ...error.mock.calls] };
  };

  it.each([
    ['one file', ['a.jpg'], '"a.jpg" was saved under a new name: "a-1".'],
    ['with a free one', ['a.jpg', 'c.jpg'], 'Saved under a new name: "a-1".'],
  ])(
    'gives the name Cloudinary chose for %s',
    async (_case, names, message) => {
      const { store } = cloudinary({}, { ids: { 'a.jpg': 'a-1' } });

      expect((await drop(store, names)).messages).toEqual([[message, 10000]]);
    }
  );

  it('shows nothing when only extensions are missing', async () => {
    const { store } = cloudinary({}, { ids: { 'photo.jpg.png': 'photo.jpg' } });

    const { messages } = await drop(store, ['photo.jpg', 'photo.jpg.png']);

    expect(messages).toEqual([]);
  });

  it.each([
    [
      'a numbered file and an unchanged one reading the same',
      ['my photo.jpg', 'my-photo.jpg', 'my-photo-1.jpg.png', 'my-photo-1.mp4'],
      {},
      'my-photo-1',
    ],
    [
      'a number Cloudinary added beside a file of that name',
      ['photo.jpg', 'photo-1.mp4'],
      { 'photo.jpg': 'photo-1' },
      'photo-1',
    ],
    [
      'a number renumbered beside a file of that name',
      ['a b.jpg', 'a-b.jpg', 'a-b-1.mp4'],
      { 'a-b-1.jpg': 'a-b-1-1' },
      'a-b-1-1',
    ],
  ])('lists only %s', async (_case, names, ids, listed) => {
    const { store } = cloudinary({}, { ids });

    expect((await drop(store, names)).messages).toEqual([
      [`Saved under a new name: "${listed}".`, 10000],
    ]);
  });

  it.each([
    [
      ['a.jpg', 'no.jpg'],
      'Too large\n\nSaved under new names: "a.jpg" as "a-1".',
    ],
    [
      ['a.jpg', 'b.csv', 'no.jpg'],
      'Too large\n\nSaved under new names: "a.jpg" as "a-1".\n\nNew names chosen: "b.csv" as "b-1.csv". Check the folder to see which files were saved before uploading again.',
    ],
    [['c.jpg', 'no.jpg'], 'Too large'],
  ])('fails a drop of %j with the names saved', async (names, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store } = cloudinary(
      { '': [['b.csv']] },
      { refused: 'no.jpg', ids: { 'a.jpg': 'a-1' } }
    );

    const { failure } = await drop(store, names);

    expect(failure).toMatchObject({ message });
  });

  it('gives a thrown value that is not an error beside the names saved', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store } = cloudinary({}, { ids: { 'a.jpg': 'a-1' } });
    const answer = store.fetchFunction;
    store.fetchFunction = async (input, init) => {
      const body = init?.body as FormData | undefined;
      if (body?.get('filename') === 'no.jpg') throw 'offline';
      return answer(input, init);
    };

    const { failure } = await drop(store, ['a.jpg', 'no.jpg']);

    expect(failure).toMatchObject({
      message: 'offline\n\nSaved under new names: "a.jpg" as "a-1".',
    });
  });

  it.each([
    ['R&D', 'R'],
    ['C#', 'C'],
  ])('checks the folder %s itself', async (folder, cut) => {
    const elsewhere = cloudinary({ [cut]: [['a.csv']] });
    await drop(elsewhere.store, ['a.csv'], folder);
    expect(elsewhere.sent).toEqual(['a.csv']);

    const here = cloudinary({ [folder]: [['x.csv'], ['a.csv']] });
    await drop(here.store, ['a.csv'], folder);
    expect(here.sent).toEqual(['a-1.csv']);
  });

  it('sends nothing when a later page fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store, sent } = cloudinary(
      { 'R&D': [['x.csv'], []] },
      { failPage: 1 }
    );

    const { failure } = await drop(store, ['a.csv'], 'R&D');

    expect(failure).toBeInstanceOf(Error);
    expect(sent).toEqual([]);
  });

  it.each([
    [
      'https://res.cloudinary.com/demo/video/upload/v1/clip.mp4',
      '?resource_type=video&type=upload',
    ],
    [
      'https://demo-res.cloudinary.com/raw/authenticated/v1/a.csv',
      '?resource_type=raw&type=authenticated',
    ],
    [
      'https://res.cloudinary.com/raw/image/private/video/upload/clip.jpg',
      '?resource_type=image&type=private',
    ],
    [
      'https://res.cloudinary.com/demo/image/fetch/https://x.test/video/upload/a.jpg',
      '?resource_type=image&type=fetch',
    ],
    ...['upload', 'private', 'authenticated', 'facebook', 'unknown'].map(
      (type) => [
        `https://res.cloudinary.com/demo/image/${type}/v1/clip.jpg`,
        `?resource_type=image&type=${type}`,
      ]
    ),
    ...['raw', 'image', 'video'].map((cloud) => [
      `https://res.cloudinary.com/${cloud}/image/private/v1/clip.jpg`,
      '?resource_type=image&type=private',
    ]),
    [undefined, ''],
  ])('deletes a listed item at %s', async (src, query) => {
    const store = new CloudinaryMediaStore();
    const fetchFunction = vi.fn().mockResolvedValue(Response.json({}));
    store.fetchFunction = fetchFunction;

    await store.delete({
      type: 'file',
      id: 'a/clip',
      filename: 'clip',
      directory: 'a',
      src,
    });

    expect(fetchFunction).toHaveBeenCalledWith(
      `/api/cloudinary/media/a%2Fclip${query}`,
      { method: 'DELETE' }
    );
  });

  const deleteThroughManager = async (answer: Response) => {
    const store = new CloudinaryMediaStore();
    store.fetchFunction = async () => answer;
    const events = new EventBus();
    const seen: string[] = [];
    events.subscribe(
      ['media:delete:success', 'media:delete:failure'],
      ({ type }) => seen.push(type)
    );
    const result = await new MediaManager(store, events)
      .delete({ type: 'file', id: 'clip', filename: 'clip', directory: '' })
      .then(
        () => 'done',
        (error: Error) => error.message
      );
    return { result, seen };
  };

  it.each([
    [400, '{"message":"Only uploaded files can be deleted."}'],
    [401, '{"message":"Unauthorized"}'],
    [404, '{"message":"Not found"}'],
    [500, '{"message":"Cloudinary failed"}'],
    [500, '{"e":"not for the editor"}'],
    [500, 'null'],
    [502, '<html>Bad gateway</html>'],
  ])('reports a delete answered %i %s as failed', async (status, body) => {
    const { result, seen } = await deleteThroughManager(
      new Response(body, { status })
    );

    expect(result).toBe(
      body.startsWith('{"message"')
        ? JSON.parse(body).message
        : 'Failed to delete file'
    );
    expect(seen).toEqual(['media:delete:failure']);
  });

  it('reports a delete answered 200 as done, also for a file already gone', async () => {
    const { result, seen } = await deleteThroughManager(
      Response.json({ result: 'not found' })
    );

    expect(result).toBe('done');
    expect(seen).toEqual(['media:delete:success']);
  });

  it.each([
    [['photo.jpg', 'photo-1.jpg'], {}, ['photo-1', 'photo-1-1']],
    [['photo-1.jpg', 'photo.jpg'], {}, ['photo-2']],
    [
      ['photo.jpg', 'photo-1.png', 'photo-1-1.webp'],
      {},
      ['photo-1', 'photo-1-1', 'photo-1-1-1'],
    ],
    [['photo.jpg', 'photo-1.mp4'], {}, ['photo-1']],
    [
      ['photo.jpg', 'photo-1.jpg', "bob's.jpg"],
      { "bob's.jpg": 'bob_s' },
      ['photo-1', 'photo-1-1', 'bob_s'],
    ],
    [
      ['photo.jpg', 'photo-1.jpg', 'x.jpg.jpg'],
      { 'x.jpg.jpg': 'x.jpg' },
      ['photo-1', 'photo-1-1'],
    ],
    [
      ['a+b.jpg', 'a_b.jpg'],
      { 'a+b.jpg': 'a_b', 'a_b.jpg': 'a_b-1' },
      ['a_b', 'a_b-1'],
    ],
  ])(
    'lists every new name of %j saved by position',
    async (names, ids: Record<string, string>, listed) => {
      // Cloudinary holds `photo` and numbers what is taken, video apart.
      const taken = new Set(['photo']);
      const answers = names.map((name) => {
        const video = name.endsWith('.mp4');
        const base = ids[name] ?? name.replace(/\.[^.]+$/, '');
        let id = base;
        for (let n = 1; !video && taken.has(id); n++) id = `${base}-${n}`;
        if (!video) taken.add(id);
        return [name, id];
      });
      // With nothing held, `a_b` is free for the first of the two.
      const { store } = cloudinary({}, { ids: Object.fromEntries(answers) });

      const { messages } = await drop(store, names);

      const quoted = listed.map((name) => `"${name}"`).join(', ');
      expect(messages.map(([text]) => text)).toEqual([
        `Saved under a new name: ${quoted}.`,
      ]);
    }
  );

  it('uploads and browses on a dynamic folder account', async () => {
    const store = new CloudinaryMediaStore();
    const sent: string[] = [];
    store.fetchFunction = async (input, init) => {
      if (init?.method === 'POST') {
        const name = String((init.body as FormData).get('filename'));
        sent.push(name);
        return Response.json({ public_id: 'trips/a-1', secure_url: 'a-1' });
      }
      const offset = new URL(String(input), 'http://x').searchParams.get(
        'offset'
      );
      return Response.json({
        items: [{ type: 'file', filename: offset ? 'a.csv' : 'x.csv' }],
        offset: offset ? undefined : 'asset_folder:c1',
      });
    };

    await drop(store, ['a.csv'], 'trips');

    expect(sent).toEqual(['a-1.csv']);
  });

  it('deletes the file it just uploaded, by its kind', async () => {
    const store = new CloudinaryMediaStore();
    const fetchFunction = vi.fn().mockResolvedValue(
      Response.json({
        public_id: 'clip-1',
        secure_url:
          'https://res.cloudinary.com/demo/video/upload/v1/clip-1.mp4',
      })
    );
    store.fetchFunction = fetchFunction;
    const persisted = store.persist([
      { directory: '', file: new File(['x'], 'clip.mp4') },
    ]);
    await vi.runAllTimersAsync();
    const [saved] = await persisted;

    await store.delete(saved);

    expect(fetchFunction).toHaveBeenLastCalledWith(
      '/api/cloudinary/media/clip-1?resource_type=video&type=upload',
      { method: 'DELETE' }
    );
  });
});
