import { describe, expect, it, vi } from 'vitest';

const tinacms = vi.hoisted(() => () => ({
  DEFAULT_MEDIA_UPLOAD_TYPES: 'image/png',
  sanitizeFilename: (name: string) => name,
}));
vi.mock('../packages/next-tinacms-s3/node_modules/tinacms', tinacms);
vi.mock('../packages/next-tinacms-dos/node_modules/tinacms', tinacms);

import { DOSMediaStore } from '../packages/next-tinacms-dos/src/dos-media-store';
import { S3MediaStore } from '../packages/next-tinacms-s3/src/s3-media-store';

describe.each([
  ['S3MediaStore', S3MediaStore],
  ['DOSMediaStore', DOSMediaStore],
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
    const options = { directory: 'R&D', offset: 'a+b.jpg#1', limit: 20 };

    expect(await sentQuery(options)).toEqual({
      directory: 'R&D',
      offset: 'a+b.jpg#1',
      limit: '20',
    });
  });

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
