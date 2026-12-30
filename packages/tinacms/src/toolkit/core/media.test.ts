import { announceNewNames } from '../components/media/utils';
import { EventBus } from './event';
import {
  E_UNAUTHORIZED,
  Media,
  MediaManager,
  MediaRenameError,
  MediaStore,
  MediaUploadOptions,
} from './media';

const media = (filename: string, directory = 'products'): Media => ({
  type: 'file',
  id: filename,
  filename,
  directory,
  src: `/uploads/${directory}/${filename}`,
});

const buildStore = (overrides: Partial<MediaStore> = {}): MediaStore => ({
  accept: '*',
  async persist(_files: MediaUploadOptions[]) {
    return [];
  },
  async delete() {},
  async list() {
    return { items: [] };
  },
  ...overrides,
});

const buildManager = (store: MediaStore) => {
  const events = new EventBus();
  const seen: { type: string; [key: string]: any }[] = [];
  events.subscribe('*', (event) => seen.push(event));
  return { manager: new MediaManager(store, events), events, seen };
};

describe('MediaManager.rename', () => {
  it('delegates to the store and returns the new media', async () => {
    const renamed = media('new.jpg');
    const rename = vi.fn().mockResolvedValue(renamed);
    const { manager } = buildManager(buildStore({ rename }));

    const result = await manager.rename('products/old.jpg', 'products/new.jpg');

    expect(rename).toHaveBeenCalledWith('products/old.jpg', 'products/new.jpg');
    expect(result).toBe(renamed);
  });

  it('dispatches start then success with the resolved media', async () => {
    const renamed = media('new.jpg');
    const { manager, seen } = buildManager(
      buildStore({ rename: vi.fn().mockResolvedValue(renamed) })
    );

    await manager.rename('products/old.jpg', 'products/new.jpg');

    expect(seen.map((e) => e.type)).toEqual([
      'media:rename:start',
      'media:rename:success',
    ]);
    expect(seen[0]).toMatchObject({
      from: 'products/old.jpg',
      to: 'products/new.jpg',
    });
    expect(seen[1]).toMatchObject({
      from: 'products/old.jpg',
      to: 'products/new.jpg',
      media: renamed,
    });
  });

  it('dispatches failure and rethrows when the store rejects', async () => {
    const error = new MediaRenameError({
      code: 'NAME_COLLISION',
      message: 'already exists',
    });
    const { manager, seen } = buildManager(
      buildStore({ rename: vi.fn().mockRejectedValue(error) })
    );

    await expect(
      manager.rename('products/old.jpg', 'products/new.jpg')
    ).rejects.toBe(error);

    expect(seen.map((e) => e.type)).toEqual([
      'media:rename:start',
      'media:rename:failure',
    ]);
    expect(seen[1]).toMatchObject({
      from: 'products/old.jpg',
      to: 'products/new.jpg',
      error,
    });
  });

  it('throws UNSUPPORTED without dispatching when the store cannot rename', async () => {
    const { manager, seen } = buildManager(buildStore());

    const error = await manager
      .rename('products/old.jpg', 'products/new.jpg')
      .catch((e) => e);

    expect(error).toBeInstanceOf(MediaRenameError);
    expect(error.code).toBe('UNSUPPORTED');
    expect(seen).toHaveLength(0);
  });
});

describe('MediaManager.persist', () => {
  const upload = (name: string, directory = '') => ({
    directory,
    file: new File(['x'], name, { type: 'image/png', lastModified: 5 }),
  });

  /** A store holding the given listing pages, which records what it is sent. */
  const folderStore = (...pages: string[][]) => {
    const sent: MediaUploadOptions[][] = [];
    const list = vi.fn(
      async ({ offset }: { offset?: string | number } = {}) => {
        const page = Number(offset ?? 0);
        return {
          items: (pages[page] ?? []).map((name) => media(name)),
          nextOffset: page + 1 < pages.length ? page + 1 : undefined,
        };
      }
    );
    const store = buildStore({
      list,
      async persist(files) {
        sent.push(files);
        return files.map(({ file }) => media(file.name));
      },
    });
    const names = () => sent.map((files) => files.map((f) => f.file.name));
    return { store, list, sent, names };
  };

  it.each([
    ['my photo.jpg', 'My-Photo.jpg', 'my-photo-1.jpg'],
    ['photo.jpg', 'Photo.jpg', 'photo-1.jpg'],
    ['\u00e4.jpg', 'a\u0308.jpg', '\u00e4-1.jpg'],
    ['ΦΩΣ.jpg', 'φως.jpg', 'ΦΩΣ-1.jpg'],
    ['ss.png', 'ß.png', 'ss-1.png'],
    ['ẞ.png', 'ß.png', 'ẞ-1.png'],
    ['trips', 'trips', 'trips-1'],
    ['trips', '/trips', 'trips-1'],
    ['trips', 'trips/', 'trips-1'],
  ])('numbers %s when the folder has %s', async (name, held, saved) => {
    const { store, names } = folderStore([held]);

    await buildManager(store).manager.persist([upload(name)]);

    expect(names()).toEqual([[saved]]);
  });

  it('checks and uploads through a store that replaced the first one', async () => {
    const replacement = buildStore({
      list: vi.fn(async () => ({ items: [media('photo.jpg')] })),
      persist: vi.fn(async () => []),
    });
    const first = buildStore({
      list: vi.fn(async () => {
        manager.store = replacement;
        return { items: [] };
      }),
      persist: vi.fn(async () => []),
    });
    const { manager } = buildManager(first);

    await manager.persist([upload('photo.jpg')]);

    expect(replacement.list).toHaveBeenCalledOnce();
    expect(vi.mocked(replacement.persist).mock.calls[0][0][0].file.name).toBe(
      'photo-1.jpg'
    );
    expect(first.persist).not.toHaveBeenCalled();
  });

  it('reads every page, past an empty one, and takes the first free number', async () => {
    const { store, names, list } = folderStore(
      ['other.png'],
      [],
      ['a.png', 'a-1.png']
    );
    const { manager } = buildManager(store);

    await manager.persist([upload('a.png')]);
    await manager.persist([upload('a.png')]);

    expect(names()).toEqual([['a-2.png'], ['a-2.png']]);
    expect(list).toHaveBeenCalledTimes(6);
  });

  it('numbers two files of one drop that clean to the same name', async () => {
    const { store, names } = folderStore([]);

    await buildManager(store).manager.persist([
      upload('a b.png'),
      upload('a-b.png'),
    ]);

    expect(names()).toEqual([['a-b.png', 'a-b-1.png']]);
  });

  it.each([
    [
      ['photo.jpg', 'photo-1.jpg'],
      ['photo-2.jpg', 'photo-1.jpg'],
    ],
    [
      ['photo-1.jpg', 'photo.jpg'],
      ['photo-1.jpg', 'photo-2.jpg'],
    ],
  ])('never numbers onto another file of the drop %o', async (drop, saved) => {
    const { store, names } = folderStore(['photo.jpg']);

    await buildManager(store).manager.persist(drop.map((name) => upload(name)));

    expect(names()).toEqual([saved]);
  });

  it.each([
    [undefined, ''],
    [null, ''],
    ['/', ''],
    ['/a', 'a'],
    ['./a//b/', 'a/b'],
  ])('lists the folder of %s as "%s"', async (directory, folder) => {
    const { store, list, sent } = folderStore([]);

    await buildManager(store).manager.persist([
      { directory, file: upload('a.png').file } as MediaUploadOptions,
    ]);

    expect(list.mock.calls[0][0]).toMatchObject({ directory: folder });
    expect(sent[0][0].directory).toBe(directory ?? '');
    expect(list).toHaveBeenCalledTimes(1);
  });

  it('keeps the file type and date of a numbered file, and an unchanged file', async () => {
    const { store, sent } = folderStore(['a.png']);
    const free = upload('b.png');

    await buildManager(store).manager.persist([upload('a.png'), free]);

    expect(sent[0][0].file).toMatchObject({
      name: 'a-1.png',
      type: 'image/png',
      lastModified: 5,
    });
    expect(sent[0][1].file).toBe(free.file);
  });

  it('makes a second upload wait for the first, also when it fails', async () => {
    const held: string[] = [];
    let fails = true;
    const { manager } = buildManager(
      buildStore({
        list: async () => ({ items: held.map((name) => media(name)) }),
        async persist(files) {
          await new Promise((resolve) => setTimeout(resolve, 5));
          if (fails) {
            fails = false;
            throw new Error('offline');
          }
          held.push(...files.map((f) => f.file.name));
          return [];
        },
      })
    );

    await Promise.allSettled(
      [1, 2, 3].map(() => manager.persist([upload('a.png')]))
    );

    expect(held).toEqual(['a.png', 'a-1.png']);
  });

  it('sends the files given at the call when the caller changes its array', async () => {
    const { store, names, sent } = folderStore([]);
    const files = [upload('a.png', 'x'), upload('b.png', 'x')];

    const done = buildManager(store).manager.persist(files);
    files[0].directory = 'y';
    files[1] = upload('c.png');
    files.push(upload('d.png'));
    await done;

    expect(names()).toEqual([['a.png', 'b.png']]);
    expect(sent[0][0].directory).toBe('x');
  });

  it.each([
    ['a static store', { isStatic: true }, [upload('a.png')]],
    ['an empty drop', {}, []],
  ])('lists nothing for %s', async (_case, overrides, files) => {
    const { store, list } = folderStore([]);

    await buildManager({ ...store, ...overrides }).manager.persist(files);

    expect(list).not.toHaveBeenCalled();
  });

  it.each([
    ['fails', async () => Promise.reject(new TypeError('x is undefined'))],
    ['repeats a page', async () => ({ items: [], nextOffset: 'same' })],
  ])('sends nothing when the listing %s', async (_case, list) => {
    const persist = vi.fn();
    const { manager, seen } = buildManager(buildStore({ list, persist }));

    await expect(manager.persist([upload('a.png')])).rejects.toThrow(
      "Couldn't check the folder for files with the same name"
    );

    expect(persist).not.toHaveBeenCalled();
    expect(seen.map((e) => e.type)).toEqual([
      'media:upload:start',
      'media:upload:failure',
    ]);
  });

  it('passes on a MediaListError from the listing', async () => {
    const { manager } = buildManager(
      buildStore({ list: () => Promise.reject(E_UNAUTHORIZED) })
    );

    await expect(manager.persist([upload('a.png')])).rejects.toBe(
      E_UNAUTHORIZED
    );
  });

  it('wraps a shared store error afresh each time a numbered drop fails', async () => {
    const shared = Object.assign(new TypeError('Too large'), { status: 413 });
    const { manager, seen } = buildManager(
      buildStore({
        list: async () => ({ items: [media('a.png')] }),
        persist: () => Promise.reject(shared),
      })
    );
    const drop = () =>
      manager.persist([upload('a.png'), upload('b.png')]).catch((e) => e);

    await drop();
    const error = await drop();

    expect(error.message).toBe(
      'Too large\n\nNew names chosen: "a.png" as "a-1.png". Check the folder to see which files were saved before uploading again.'
    );
    expect(error.name).toBe('TypeError');
    expect(error.status).toBe(413);
    expect(error.cause).toBe(shared);
    expect(shared.message).toBe('Too large');
    expect(seen.at(-1)).toMatchObject({ error });
    expect(seen.map((e) => e.type)).not.toContain('media:list:start');
  });

  it('gives a thrown value that is not an error as the reason', async () => {
    const { manager } = buildManager(
      buildStore({
        list: async () => ({ items: [media('a.png')] }),
        persist: () => Promise.reject('Quota full'),
      })
    );

    await expect(
      manager.persist([upload('a.png'), upload('b.png')])
    ).rejects.toMatchObject({
      name: 'Error',
      cause: 'Quota full',
      message: expect.stringMatching(/^Quota full\n\nNew names chosen:/),
    });
  });

  it.each([
    ['one file', ['a.png']],
    ['no new name', ['b.png', 'c.png']],
  ])('passes on the store error for %s', async (_case, names) => {
    const refused = new Error('Too large');
    const { manager } = buildManager(
      buildStore({
        list: async () => ({ items: [media('a.png')] }),
        persist: () => Promise.reject(refused),
      })
    );

    await expect(
      manager.persist(names.map((name) => upload(name)))
    ).rejects.toBe(refused);
  });
});

describe('MediaManager.persist and what it was given', () => {
  const file = (name: string) => new File(['x'], name);
  const withoutExtension = (name: string) => name.replace(/\.[^.]+$/, '');

  const drop = async (
    files: File[],
    held: string[],
    reverse = false,
    savedName = (name: string) => name
  ) => {
    const info = vi.fn();
    const error = vi.fn();
    const { manager } = buildManager(
      buildStore({
        list: async () => ({ items: held.map((name) => media(name)) }),
        async persist(sent) {
          const saved = sent.map((upload) =>
            media(savedName(upload.file.name))
          );
          return reverse ? saved.reverse() : saved;
        },
      })
    );
    const saved = await manager.persist(
      files.map((f) => ({ directory: '', file: f }))
    );
    announceNewNames({ info, error }, files, saved);
    return [...info.mock.calls, ...error.mock.calls].map(([text]) => text);
  };

  it.each([
    ['photo.jpg', 'photo-1.jpg'],
    ['report.pdf', 'report-1.pdf'],
  ])(
    'names the number given to %s beside a file with that name before its extension',
    async (name, numbered) => {
      const files = [file(name), file(`${numbered}.png`)];
      const message = [`Saved under a new name: "${numbered}".`];

      expect(await drop(files, [name])).toEqual(message);
      expect(await drop(files, [name], true)).toEqual(message);
    }
  );

  it.each([false, true])(
    'lists every number the check gave, reversed %s',
    async (reverse) => {
      const [text] = await drop(
        [file('photo.jpg'), file('photo-1.jpg.png')],
        ['photo.jpg', 'photo-1.jpg.png'],
        reverse
      );

      expect(text).toContain('"photo-1.jpg"');
      expect(text).toContain('"photo-1.jpg-1.png"');
    }
  );

  it('names a number with no extension beside a file with that number', async () => {
    const files = [file('trips'), file('trips-1.jpg')];

    expect(await drop(files, ['trips'])).toEqual([
      'Saved under a new name: "trips-1".',
    ]);
  });

  it('shows nothing when the same File is dropped after its name became free', async () => {
    const same = file('a.png');
    await drop([same], ['a.png']);

    expect(await drop([same], [])).toEqual([]);
  });

  it.each([false, true])(
    'names a number that reads as another dropped file without its extension (reversed %s)',
    async (reverse) => {
      const files = [
        file('my photo.jpg'),
        file('my-photo.jpg'),
        file('my-photo-1.mp4'),
      ];
      expect(await drop(files, [], reverse, withoutExtension)).toEqual([
        'Saved under a new name: "my-photo-1".',
      ]);
    }
  );

  it('leaves a short name alone when a dotted number was taken meanwhile', async () => {
    const answer = (name: string) =>
      name === 'a.b-1.csv' ? 'a.b-2.csv' : withoutExtension(name);
    expect(
      await drop([file('a.b.csv'), file('a.jpg')], ['a.b.csv'], false, answer)
    ).toEqual(['Saved under a new name: "a.b-2.csv".']);
  });

  it('names every number given to one File dropped twice', async () => {
    const photo = file('photo.jpg');
    expect(
      await drop([photo, photo, file('photo-1.jpg.png')], ['photo.jpg'])
    ).toEqual(['Saved under a new name: "photo-1.jpg", "photo-2.jpg".']);
  });

  it('passes on a file the caller reads through a getter', async () => {
    const persist = vi.fn(async () => []);
    const { manager } = buildManager(
      buildStore({ list: async () => ({ items: [] }), persist })
    );
    const selected = file('b.png');
    class Entry {
      directory = '';
      get file() {
        return selected;
      }
    }

    await manager.persist([new Entry()]);

    expect(persist).toHaveBeenCalledWith([
      expect.objectContaining({ file: selected }),
    ]);
  });

  it('reads an entry getter once, so the first file is sent', async () => {
    const persist = vi.fn(async () => []);
    const { manager } = buildManager(
      buildStore({ list: async () => ({ items: [] }), persist })
    );
    const queue = [file('first.jpg'), file('second.jpg')];
    const entry = {
      directory: '',
      get file() {
        return queue.shift()!;
      },
    };

    await manager.persist([entry]);

    expect(persist).toHaveBeenCalledWith([
      expect.objectContaining({
        file: expect.objectContaining({ name: 'first.jpg' }),
      }),
    ]);
  });

  it.each([
    ['keeps its name', 'b.png', ''],
    ['gets a number', 'a.png', ''],
    ['has no folder', 'b.png', undefined],
    ['goes to a static store', 'a.png', '', true],
  ])(
    'passes extra fields on for a file that %s',
    async (_case, name, directory, isStatic = false) => {
      const persist = vi.fn(async () => []);
      const { manager } = buildManager(
        buildStore({
          isStatic,
          list: async () => ({ items: [media('a.png')] }),
          persist,
        })
      );
      const given = { directory, file: file(name), alt: 'A cat' };

      await manager.persist([given as MediaUploadOptions]);

      expect(persist).toHaveBeenCalledWith([
        expect.objectContaining({ alt: 'A cat' }),
      ]);
      expect(given.directory).toBe(directory);
      expect(given.file.name).toBe(name);
    }
  );
});
