import type { Mock } from 'vitest';
import { S3Client } from '../../../../next-tinacms-s3/node_modules/@aws-sdk/client-s3';
import { createMediaHandlers } from '../../../../next-tinacms-azure/src/handlers';
import { AzureMediaStore } from '../../../../next-tinacms-azure/src/azure-media-store';
import { createMediaHandler } from '../../../../next-tinacms-s3/src/handlers';
import { S3MediaStore } from '../../../../next-tinacms-s3/src/s3-media-store';
import { newNamesMessage } from '../components/media/utils';
import { EventBus } from './event';
import { MediaManager, type MediaStore } from './media';

// Storage is stubbed; the store, its handler and the manager are the real ones.
const blobs: string[] = [];

vi.mock('next/server', () => ({ NextResponse: Response }));
vi.mock(
  '../../../../next-tinacms-azure/node_modules/@azure/storage-blob',
  () => {
    const container = {
      async *listBlobsByHierarchy(_: string, { prefix }: { prefix: string }) {
        for (const name of blobs) {
          if (name.startsWith(prefix)) yield { kind: 'blob', name };
        }
      },
      getBlockBlobClient: (name: string) => ({
        uploadData: async () => {
          blobs.push(name);
        },
      }),
    };
    return {
      BlobServiceClient: {
        fromConnectionString: () => ({ getContainerClient: () => container }),
      },
    };
  }
);

const s3Store = (held: string) => {
  const handler = createMediaHandler({
    config: {
      region: 'us-east-1',
      credentials: { accessKeyId: 'a', secretAccessKey: 'b' },
    },
    bucket: 'media',
    authorized: async () => true,
  });
  (vi.spyOn(S3Client.prototype, 'send') as Mock).mockImplementation(
    async (command: any) => {
      const { Key, Prefix } = command.input;
      if (Key) {
        if (Key === held) return {};
        throw { $metadata: { httpStatusCode: 404 } };
      }
      const inFolder = held.startsWith(Prefix);
      return { Contents: inFolder ? [{ Key: held }] : [] };
    }
  );
  vi.stubGlobal('fetch', async () => new Response());
  const store = new S3MediaStore();
  store.fetchFunction = async (url) => {
    const query = new URL(String(url), 'http://localhost').searchParams;
    let status = 200;
    let body: unknown;
    const res = {
      status(code: number) {
        status = code;
        return res;
      },
      json(value: unknown) {
        body = value;
        return res;
      },
      end: () => res,
    };
    await handler(
      { method: 'GET', query: Object.fromEntries(query) } as any,
      res as any
    );
    return Response.json(body, { status });
  };
  return store;
};

const azureStore = (held: string) => {
  blobs.splice(0, blobs.length, held);
  const handlers = createMediaHandlers({
    connectionString: 'stub',
    containerName: 'media',
    authorized: async () => true,
  });
  const store = new AzureMediaStore();
  store.fetchFunction = async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    const request = Object.assign(new Request(url, init), { nextUrl: url });
    return init?.method === 'POST'
      ? handlers.POST(request as any)
      : handlers.GET(request as any);
  };
  return store;
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe.each<[string, (held: string) => MediaStore]>([
  ['S3', s3Store],
  ['Azure', azureStore],
])('the %s store and handler behind the manager', (_, buildStore) => {
  it.each([
    ['/', 'photo.jpg'],
    ['/a', 'a/photo.jpg'],
    ['a', 'a/photo.jpg'],
  ])(
    'saves a taken photo.jpg in "%s" under a number',
    async (directory, held) => {
      const manager = new MediaManager(buildStore(held), new EventBus());
      const file = new File(['x'], 'photo.jpg', { type: 'image/jpeg' });

      const saved = await manager.persist([{ directory, file }]);

      expect(newNamesMessage([file], saved)?.text).toBe(
        '"photo.jpg" was saved under a new name: "photo-1.jpg".'
      );
    },
    10_000
  );
});
