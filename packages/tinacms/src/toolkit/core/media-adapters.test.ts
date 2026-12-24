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
