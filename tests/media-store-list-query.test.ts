import { describe, expect, it, vi } from 'vitest';

const tinacms = vi.hoisted(() => () => ({
  DEFAULT_MEDIA_UPLOAD_TYPES: 'image/png',
  sanitizeFilename: (name: string) => name,
}));
vi.mock('../packages/next-tinacms-s3/node_modules/tinacms', tinacms);
vi.mock('../packages/next-tinacms-dos/node_modules/tinacms', tinacms);
vi.mock('../packages/next-tinacms-cloudinary/node_modules/tinacms', tinacms);

import { CloudinaryMediaStore } from '../packages/next-tinacms-cloudinary/src/cloudinary-media-store';
import { createTinaCloudCloudinaryMediaStore } from '../packages/next-tinacms-cloudinary/src/cloudinary-tina-cloud-media-store';

import { DOSMediaStore } from '../packages/next-tinacms-dos/src/dos-media-store';
import { S3MediaStore } from '../packages/next-tinacms-s3/src/s3-media-store';

describe.each([
  ['S3MediaStore', S3MediaStore],
  ['DOSMediaStore', DOSMediaStore],
  ['CloudinaryMediaStore', CloudinaryMediaStore],
])('%s.list', (_, Store) => {
  const sentQuery = async (options: Parameters<S3MediaStore['list']>[0]) => {
    const store = new Store();
    const fetchFunction = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ items: [] })));
    store.fetchFunction = fetchFunction;
    await store.list(options);
    const url = new URL(fetchFunction.mock.calls[0][0], 'http://localhost');
    return Object.fromEntries(url.searchParams);
  };

  it('sends a folder and cursor holding &, + and # unchanged', async () => {
    const options = { directory: 'R&D', offset: 'a+b/c=#1', limit: 20 };

    expect(await sentQuery(options)).toEqual({
      directory: 'R&D',
      offset: 'a+b/c=#1',
      limit: '20',
    });
  });

  it.each(['C#', 'a+b', '100%', 'album%20one'])(
    'sends the folder %s unchanged',
    async (directory) => {
      expect(await sentQuery({ directory })).toEqual({ directory });
    }
  );

  it('sends ordinary values and leaves empty ones out', async () => {
    const options = { directory: 'photos/2024', offset: '', limit: 20 };

    expect(await sentQuery(options)).toEqual({
      directory: 'photos/2024',
      limit: '20',
    });
  });

  it('sends U+FFFD for half an emoji in a folder name', async () => {
    const options = { directory: 'post-\ud83d' };

    expect(await sentQuery(options)).toEqual({ directory: 'post-\ufffd' });
  });
});

describe('TinaCloudCloudinaryMediaStore.list', () => {
  it('adds clientID to the folder it was asked for', async () => {
    const fetchWithToken = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify({ items: [] })));
    const Store = createTinaCloudCloudinaryMediaStore();
    const store = new Store({
      clientId: 'abc',
      authProvider: { fetchWithToken },
    } as never);

    await store.list({ directory: 'C#', limit: 20 });

    const url = new URL(fetchWithToken.mock.calls[0][0], 'http://localhost');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      directory: 'C#',
      limit: '20',
      clientID: 'abc',
    });
  });
});

describe('TinaCloudCloudinaryMediaStore.delete', () => {
  it('adds clientID after the kind of file', async () => {
    const fetchWithToken = vi.fn().mockResolvedValue(new Response('{}'));
    const Store = createTinaCloudCloudinaryMediaStore();
    const store = new Store({
      clientId: 'abc',
      authProvider: { fetchWithToken },
    } as never);

    await store.delete({
      type: 'file',
      id: 'clip',
      filename: 'clip',
      directory: '/',
      src: 'https://res.cloudinary.com/demo/video/upload/v1/clip.mp4',
    });

    expect(fetchWithToken.mock.calls[0][0]).toBe(
      '/api/cloudinary/media/clip?resource_type=video&type=upload&clientID=abc'
    );
  });
});

describe('TinaCloudCloudinaryMediaStore.delete', () => {
  it.each([
    [400, '{"message":"Only uploaded files can be deleted."}', 'Only uploaded'],
    [401, '{"message":"Unauthorized"}', 'Unauthorized'],
    [500, '{}', 'Failed to delete file'],
    [502, '<html>Bad gateway</html>', 'Failed to delete file'],
  ])('rejects a delete answered %i', async (status, body, message) => {
    const Store = createTinaCloudCloudinaryMediaStore();
    const store = new Store({
      clientId: 'abc',
      authProvider: {
        fetchWithToken: async () => new Response(body, { status }),
      },
    } as never);

    await expect(
      store.delete({ type: 'file', id: 'clip' } as never)
    ).rejects.toThrow(message);
  });
});
