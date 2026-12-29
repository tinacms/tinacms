import { beforeEach, describe, expect, it, vi } from 'vitest';

// escapeSearchValue is unit-tested in cloudinary-search-expression.test.ts;
// these guard the wiring that carries a directory into the Search API.
const { search, api } = vi.hoisted(() => {
  const api = {
    config: vi.fn(),
    root_folders: vi.fn(),
    sub_folders: vi.fn(),
  };
  const stub: Record<string, unknown> = {};
  Object.assign(stub, {
    expression: vi.fn(() => stub),
    max_results: vi.fn(() => stub),
    next_cursor: vi.fn(() => stub),
    execute: vi.fn(async () => ({ resources: [], next_cursor: undefined })),
  });
  return { search: stub, api };
});

// Mock via the path handlers.ts resolves, not the bare specifier: pnpm nests
// cloudinary under the package, so the two ids differ and the mock would miss.
vi.mock('../packages/next-tinacms-cloudinary/node_modules/cloudinary', () => ({
  v2: { config: vi.fn(), search, api, uploader: {} },
}));

import { createMediaHandler } from '../packages/next-tinacms-cloudinary/src/handlers';

const handler = createMediaHandler({
  cloud_name: 'test-cloud',
  api_key: 'test-key',
  api_secret: 'test-secret',
  authorized: async () => true,
});

// filesOnly short-circuits before the folders API, so only search needs a stub.
const list = async (directory: unknown) => {
  const res: Record<string, unknown> = {};
  Object.assign(res, {
    status: vi.fn(() => res),
    json: vi.fn(() => res),
    end: vi.fn(() => res),
  });
  await handler(
    { method: 'GET', query: { directory, filesOnly: 'true' } } as never,
    res as never
  );
  return res;
};

const expression = () => search.expression as ReturnType<typeof vi.fn>;
const lastExpression = () => expression().mock.calls.at(-1)?.[0];

describe('listMedia search expression', () => {
  beforeEach(() => vi.clearAllMocks());

  it('passes an ordinary directory through unchanged', async () => {
    await list('photos/2026');
    expect(lastExpression()).toBe('folder="photos/2026"');
  });

  it('escapes the directory rather than interpolating it raw', async () => {
    await list('uploads" OR public_id="*');
    expect(lastExpression()).toBe('folder="uploads\\" OR public_id=\\"\\*"');
  });

  it('narrows a repeated directory param to its first value', async () => {
    await list(['photos', 'other']);
    expect(lastExpression()).toBe('folder="photos"');
  });

  it('lists the root without consulting the escaper', async () => {
    await list(undefined);
    expect(lastExpression()).toBe('folder=""');
  });

  it('rejects a traversing directory before it reaches the Search API', async () => {
    const res = await list('../../etc');
    expect(expression()).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
  });
});

describe('listMedia by folder mode', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.config.mockReset();
    api.root_folders.mockResolvedValue({ folders: [] });
    api.sub_folders.mockResolvedValue({ folders: [] });
  });

  // The mode is remembered by cloud name, so each case has its own.
  const account = (cloud_name: string, folder_mode?: unknown) => {
    api.config.mockResolvedValue({ settings: { folder_mode } });
    const handle = createMediaHandler({
      cloud_name,
      api_key: 'test-key',
      api_secret: 'test-secret',
      authorized: async () => true,
    });
    return async (query: Record<string, unknown> = {}) => {
      const res = { status: vi.fn(), json: vi.fn() };
      res.status.mockReturnValue(res);
      await handle({ method: 'GET', query } as never, res as never);
      return res;
    };
  };

  const found = (next_cursor?: string) =>
    (search.execute as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      resources: [
        {
          public_id: 'trips/photo',
          asset_folder: 'old',
          secure_url: 'https://x.test/photo.jpg',
        },
      ],
      next_cursor,
    });

  it.each([
    [undefined, 'asset_folder=""'],
    ['', 'asset_folder=""'],
    ['/', 'asset_folder=""'],
    ['trips/2026', 'asset_folder="trips/2026"'],
    ['a" OR x="*', 'asset_folder="a\\" OR x=\\"\\*"'],
  ])('searches a dynamic account for %j', async (directory, expected) => {
    const list = account(`dynamic ${directory}`, 'dynamic');

    await list({ directory });

    expect(lastExpression()).toBe(expected);
  });

  it('gives a file the folder it is in, and pages by the same field', async () => {
    const list = account('paged', 'dynamic');
    found('a+b');

    const first = await list({ directory: 'old', filesOnly: 'true' });

    expect(first.json.mock.calls[0][0]).toMatchObject({
      items: [{ id: 'trips/photo', filename: 'photo', directory: 'old' }],
      offset: 'asset_folder:a+b',
    });

    api.config.mockRejectedValue(new Error('offline'));
    const elsewhere = account('never read', undefined);
    const second = await elsewhere({
      directory: 'old',
      offset: ['asset_folder:a+b', 'x'],
    });

    expect(lastExpression()).toBe('asset_folder="old"');
    expect(search.next_cursor).toHaveBeenLastCalledWith('a+b');
    expect(second.json.mock.calls[0][0].offset).toBeUndefined();
    expect(api.config).toHaveBeenCalledTimes(1);
  });

  it('keeps a fixed account as it was, reading the mode once', async () => {
    const list = account('fixed', 'fixed');
    found('c1');

    const res = await list({ directory: 'trips', filesOnly: 'true' });
    await list({ offset: 'c1' });
    await list();

    expect(res.json.mock.calls[0][0]).toMatchObject({
      items: [{ directory: 'trips' }],
      offset: 'c1',
    });
    expect(expression().mock.calls.map(([query]) => query)).toEqual([
      'folder="trips"',
      'folder=""',
      'folder=""',
    ]);
    expect(api.config).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      'the read fails',
      () => Promise.reject({ error: { http_code: 420, message: 'limit' } }),
    ],
    ['the answer names no mode', () => Promise.resolve({ settings: {} })],
  ])('searches by folder and reads again when %s', async (name, answer) => {
    const log = vi.spyOn(console, 'log');
    const error = vi.spyOn(console, 'error');
    const list = account(name, 'dynamic');
    api.config.mockImplementationOnce(answer);

    await list({ directory: 'trips' });
    await list({ directory: 'trips' });

    expect(expression().mock.calls.map(([query]) => query)).toEqual([
      'folder="trips"',
      'asset_folder="trips"',
    ]);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    log.mockRestore();
    error.mockRestore();
  });

  it('takes any 404 for the sub-folders of a new dynamic folder as none', async () => {
    const list = account('missing folder', 'dynamic');
    api.sub_folders.mockRejectedValue({
      error: { http_code: 404, message: 'No such folder' },
    });

    const res = await list({ directory: 'new' });

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ items: [], offset: undefined });
  });

  it('takes a 404 with no message on a dynamic account as none', async () => {
    const list = account('bare 404', 'dynamic');
    api.sub_folders.mockRejectedValue({ error: { http_code: 404 } });

    const res = await list({ directory: 'new' });

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ items: [], offset: undefined });
  });

  it.each([
    ['dynamic', undefined],
    ['fixed', '/'],
  ])(
    'fails on a %s account when the root folders answer 404',
    async (mode, directory) => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const list = account(`root 404, ${mode}`, mode);
      api.root_folders.mockRejectedValue({
        error: {
          http_code: 404,
          message: "Can't find folder with path",
        },
      });

      const res = await list({ directory });

      expect(res.status).toHaveBeenCalledWith(500);
      vi.restoreAllMocks();
    }
  );

  it.each([
    [
      'dynamic',
      () => Promise.resolve({ settings: { folder_mode: 'dynamic' } }),
    ],
    ['fixed', () => Promise.resolve({ settings: { folder_mode: 'fixed' } })],
    ['unreadable', () => Promise.reject({ error: { http_code: 420 } })],
  ])(
    'goes by the status over the message on a %s account',
    async (mode, config) => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const list = account(`403 with the text, ${mode}`, mode);
      api.config.mockImplementationOnce(config);
      api.sub_folders.mockRejectedValue({
        error: { http_code: 403, message: "Can't find folder with path trips" },
      });

      const res = await list({ directory: 'trips' });

      expect(res.status).toHaveBeenCalledWith(500);
      vi.restoreAllMocks();
    }
  );

  it('takes a 404 with the text on a fixed account as none', async () => {
    const list = account('fixed 404 with the text', 'fixed');
    api.sub_folders.mockRejectedValue({
      error: { http_code: 404, message: "Can't find folder with path new" },
    });

    const res = await list({ directory: 'new' });

    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ items: [], offset: undefined });
  });

  // The SDK's shape for a status it has no case for.
  it('fails on a status the SDK gives no message body for', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const list = account('502', 'fixed');
    api.sub_folders.mockRejectedValue({ http_code: 502, message: 'Bad' });

    const res = await list({ directory: 'trips' });

    expect(res.status).toHaveBeenCalledWith(500);
    vi.restoreAllMocks();
  });

  it.each([
    ['dynamic', 403],
    ['fixed', 404],
  ])(
    'still fails on a %s account when the sub-folders answer %i',
    async (mode, http_code) => {
      vi.spyOn(console, 'log').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const list = account(`${mode} ${http_code}`, mode);
      api.sub_folders.mockRejectedValue({
        error: { http_code, message: 'No' },
      });

      const res = await list({ directory: 'trips' });

      expect(res.status).toHaveBeenCalledWith(500);
      vi.restoreAllMocks();
    }
  );

  it('asks nothing of Cloudinary for a refused folder', async () => {
    const list = account('refused', 'dynamic');

    await list({ directory: '../../etc' });

    expect(api.config).not.toHaveBeenCalled();
    expect(expression()).not.toHaveBeenCalled();
  });
});
