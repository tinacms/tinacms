import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../packages/next-tinacms-s3/node_modules/tinacms', () => ({
  DEFAULT_MEDIA_UPLOAD_TYPES: 'image/png',
  sanitizeFilename: (name: string) => name,
}));

import { S3Client } from '../packages/next-tinacms-s3/node_modules/@aws-sdk/client-s3';
import { createMediaHandler } from '../packages/next-tinacms-s3/src/handlers';
import { S3MediaStore } from '../packages/next-tinacms-s3/src/s3-media-store';

const jsonResponse = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as Response;

let putFetch: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers();
  putFetch = vi.fn().mockResolvedValue(jsonResponse(200, {}));
  vi.stubGlobal('fetch', putFetch);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const persist = async (uploadUrlResponse: Response, file: File) => {
  const store = new S3MediaStore();
  const fetchFunction = vi.fn().mockResolvedValue(uploadUrlResponse);
  store.fetchFunction = fetchFunction;
  const settled = store.persist([{ directory: '', file }]).then(
    (value) => ({ value }),
    (error) => ({ error })
  );
  await vi.runAllTimersAsync();
  return { result: await settled, fetchFunction };
};

const png = () => new File(['png'], 'photo.png', { type: 'image/png' });

describe('S3MediaStore.persist', () => {
  it('sends the file type when asking for an upload URL', async () => {
    const { fetchFunction } = await persist(
      jsonResponse(200, { signedUrl: 'https://s3/put', src: 'https://cdn/x' }),
      png()
    );
    const url = new URL(fetchFunction.mock.calls[0][0], 'http://localhost');
    expect(url.searchParams.get('key')).toBe('photo.png');
    expect(url.searchParams.get('contentType')).toBe('image/png');
  });

  it('sends application/octet-stream when the file has no type', async () => {
    const { fetchFunction } = await persist(
      jsonResponse(200, { signedUrl: 'https://s3/put', src: 'https://cdn/x' }),
      new File(['x'], 'data.bin')
    );
    const url = new URL(fetchFunction.mock.calls[0][0], 'http://localhost');
    expect(url.searchParams.get('contentType')).toBe(
      'application/octet-stream'
    );
  });

  it('uses the headers returned with the upload URL', async () => {
    await persist(
      jsonResponse(200, {
        signedUrl: 'https://s3/put',
        src: 'https://cdn/x',
        headers: { 'Content-Type': 'image/x-png' },
      }),
      png()
    );
    expect(putFetch).toHaveBeenCalledWith(
      'https://s3/put',
      expect.objectContaining({ headers: { 'Content-Type': 'image/x-png' } })
    );
  });

  it('falls back to the file type when no headers are returned', async () => {
    await persist(
      jsonResponse(200, { signedUrl: 'https://s3/put', src: 'https://cdn/x' }),
      png()
    );
    expect(putFetch).toHaveBeenCalledWith(
      'https://s3/put',
      expect.objectContaining({ headers: { 'Content-Type': 'image/png' } })
    );
  });

  it('surfaces a rejected type as an error', async () => {
    const { result } = await persist(
      jsonResponse(415, { message: 'Unsupported file type' }),
      png()
    );
    expect((result as { error: Error }).error.message).toBe(
      'Unsupported file type'
    );
    expect(putFetch).not.toHaveBeenCalled();
  });
});

/** A real store and handler over an in-memory bucket holding `keys`. */
const bucketStore = (keys: string[], mediaRoot = '') => {
  const bucket = new Set(keys);
  // The SDK's inherited `send` does not type-resolve from outside the package.
  const client = S3Client.prototype as unknown as {
    send(command: {
      constructor: { name: string };
      input: { Key?: string; Prefix?: string };
    }): Promise<unknown>;
  };
  vi.spyOn(client, 'send').mockImplementation(async (command) => {
    const { Key = '', Prefix = '' } = command.input;
    switch (command.constructor.name) {
      case 'HeadObjectCommand':
        if (!bucket.has(Key)) throw { $metadata: { httpStatusCode: 404 } };
        return { $metadata: { httpStatusCode: 200 } };
      case 'DeleteObjectCommand':
        bucket.delete(Key);
        return {};
      case 'ListObjectsCommand':
        return {
          Contents: [...bucket]
            .filter((key) => key.startsWith(Prefix))
            .filter((key) => !key.slice(Prefix.length).includes('/'))
            .map((Key) => ({ Key })),
        };
      default:
        throw new Error(`unexpected ${command.constructor.name}`);
    }
  });
  putFetch.mockImplementation(async (signedUrl: string) => {
    const { pathname } = new URL(signedUrl);
    bucket.add(decodeURIComponent(pathname.slice('/bucket/'.length)));
    return jsonResponse(200, {});
  });

  const handler = createMediaHandler({
    config: {
      region: 'us-east-1',
      credentials: { accessKeyId: 'a', secretAccessKey: 'b' },
      endpoint: 'http://127.0.0.1:9000',
      forcePathStyle: true,
    },
    bucket: 'bucket',
    mediaRoot,
    authorized: async () => true,
  });
  const store = new S3MediaStore();
  store.fetchFunction = async (input, init) => {
    const url = new URL(String(input), 'http://localhost');
    const method = init?.method ?? 'GET';
    // Next splits [...media] on "/" and then decodes each segment once.
    const media = url.pathname
      .slice('/api/s3/'.length)
      .split('/')
      .map(decodeURIComponent);
    const query = {
      ...Object.fromEntries(url.searchParams),
      ...(method === 'DELETE' ? { media } : {}),
    };
    let status = 200;
    let body: unknown;
    const res = {
      status: (code: number) => {
        status = code;
        return res;
      },
      json: (value: unknown) => {
        body = value;
        return res;
      },
    };
    await handler({ method, query } as never, res as never);
    return jsonResponse(status, body);
  };

  const upload = async (directory: string, ...names: string[]) => {
    let done = false;
    const settled = store
      .persist(
        names.map((name) => ({
          directory,
          file: new File(['x'], name, { type: 'image/png' }),
        }))
      )
      .then(
        (items) => ({ items, error: undefined }),
        (error: Error) => ({ items: undefined, error })
      )
      .finally(() => {
        done = true;
      });
    while (!done) await vi.advanceTimersByTimeAsync(500);
    return settled;
  };

  return { store, upload, keys: () => [...bucket].sort() };
};

describe('S3MediaStore.delete', () => {
  it.each`
    directory        | mediaRoot  | key                        | others
    ${'posts'}       | ${''}      | ${'posts/photo.png'}       | ${['photo.png']}
    ${'posts/'}      | ${''}      | ${'posts/photo.png'}       | ${['photo.png']}
    ${'posts/2024'}  | ${''}      | ${'posts/2024/photo.png'}  | ${['photo.png', 'posts/photo.png']}
    ${'Blog Images'} | ${''}      | ${'Blog Images/photo.png'} | ${['photo.png']}
    ${'a+b 100%'}    | ${''}      | ${'a+b 100%/photo.png'}    | ${['photo.png']}
    ${''}            | ${''}      | ${'photo.png'}             | ${['posts/photo.png']}
    ${'/'}           | ${''}      | ${'photo.png'}             | ${['posts/photo.png']}
    ${'/posts'}      | ${''}      | ${'posts/photo.png'}       | ${['photo.png']}
    ${'posts'}       | ${'media'} | ${'media/posts/photo.png'} | ${['media/photo.png', 'photo.png']}
  `(
    'removes only the file just uploaded to "$directory" (mediaRoot "$mediaRoot")',
    async ({ directory, mediaRoot, key, others }) => {
      const { store, upload, keys } = bucketStore(others, mediaRoot);
      const { items } = await upload(directory, 'photo.png');
      expect(keys()).toEqual([...others, key].sort());

      await store.delete(items[0]);

      expect(keys()).toEqual([...others].sort());
    }
  );

  it('removes only the file just uploaded to a folder named like the mediaRoot', async () => {
    const others = ['media/media/sibling.png', 'photo.png'];
    const { store, upload, keys } = bucketStore(others, 'media');
    const { items } = await upload('media', 'photo.png');
    expect(keys()).toHaveLength(others.length + 1);

    await store.delete(items[0]);

    expect(keys()).toEqual([...others].sort());
  });

  it.each(['posts', 'posts/', 'posts/2024', '', '/', '/posts'])(
    'gives an upload to "%s" the same id as the listing does',
    async (directory) => {
      const { store, upload } = bucketStore([]);
      const { items } = await upload(directory, 'photo.png');
      const listed = await store.list({ directory });
      expect(listed.items.map((item) => item.id)).toEqual([items[0].id]);
    }
  );

  it('gives an upload under a mediaRoot an id relative to it', async () => {
    const { store, upload } = bucketStore([], 'media');
    const { items } = await upload('posts', 'photo.png');
    const listed = await store.list({ directory: 'posts' });

    expect(items[0].id).toBe('posts/photo.png');
    expect(listed.items.map((item) => item.id)).toEqual([
      'media/posts/photo.png',
    ]);
  });

  it.each(['', 'media'])(
    'removes only the listed file (mediaRoot "%s")',
    async (mediaRoot) => {
      const root = mediaRoot && `${mediaRoot}/`;
      const { store, keys } = bucketStore(
        [`${root}photo.png`, `${root}posts/photo.png`],
        mediaRoot
      );
      const listed = await store.list({ directory: 'posts' });

      await store.delete(listed.items[0]);

      expect(keys()).toEqual([`${root}photo.png`]);
    }
  );

  it('removes the matching file of several uploaded together', async () => {
    const { store, upload, keys } = bucketStore(['a.png', 'b.png']);
    const { items } = await upload('posts', 'a.png', 'b.png');

    await store.delete(items[1]);

    expect(keys()).toEqual(['a.png', 'b.png', 'posts/a.png']);
  });

  it('returns no items when a later file is refused', async () => {
    const { upload, keys } = bucketStore(['posts/b.png']);
    const { items, error } = await upload('posts', 'a.png', 'b.png');
    expect(error?.message).toBe('key already exists');
    expect(items).toBeUndefined();
    expect(keys()).toEqual(['posts/a.png', 'posts/b.png']);
  });

  // The media manager puts a slash in front of the top folder, and of a folder
  // reached with the back arrow or a breadcrumb.
  it.each([
    ['', 'photo.png'],
    ['/', 'photo.png'],
    ['/a', 'a/photo.png'],
    ['a', 'a/photo.png'],
    ['//a/', 'a/photo.png'],
  ])('saves into the folder %j as %s', async (directory, key) => {
    const { upload, keys } = bucketStore([]);
    await upload(directory, 'photo.png');
    expect(keys()).toEqual([key]);
  });
});
