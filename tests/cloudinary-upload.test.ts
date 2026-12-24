import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { uploader, api } = vi.hoisted(() => ({
  uploader: { upload: vi.fn() },
  api: { resources: vi.fn() },
}));

// Mock via the path handlers.ts resolves, as cloudinary-list-media.test.ts does.
vi.mock('../packages/next-tinacms-cloudinary/node_modules/cloudinary', () => ({
  v2: { config: vi.fn(), search: {}, api, uploader },
}));

import { createMediaHandler } from '../packages/next-tinacms-cloudinary/src/handlers';

const boundary = 'tina-test-boundary';

/** Ids already in the account, and what each successful upload sent. */
let assets: Set<string>;
let written: string[];

const resourceTypeOf = (filePath: string) =>
  filePath.endsWith('.csv') ? 'raw' : 'image';

beforeEach(() => {
  vi.clearAllMocks();
  assets = new Set();
  written = [];
  uploader.upload.mockImplementation(async (filePath: string, options) => {
    const resource_type = resourceTypeOf(filePath);
    const { name, ext } = path.parse(filePath);
    const id =
      options.public_id ??
      `${name}${resource_type === 'raw' ? ext : ''}`.replace('+', '_');
    const folder = options.folder.replace('&', '_');
    const public_id = folder ? `${folder}/${id}` : id;
    if (assets.has(public_id)) {
      return { public_id, resource_type, existing: true };
    }
    assets.add(public_id);
    written.push(fs.readFileSync(filePath, 'utf8'));
    return { public_id, resource_type };
  });
  // One id a page, so every page has to be read.
  api.resources.mockImplementation(async ({ prefix, next_cursor }) => {
    const ids = [...assets].filter((id) => id.startsWith(prefix));
    const page = Number(next_cursor ?? 0);
    return {
      resources: ids.slice(page, page + 1).map((public_id) => ({ public_id })),
      next_cursor: page + 1 < ids.length ? String(page + 1) : undefined,
    };
  });
});

// Sends a real multipart body through multer.
const upload = async (
  filename: string,
  { directory = '', content = 'x' } = {}
) => {
  const body = Buffer.from(
    [
      `--${boundary}`,
      'Content-Disposition: form-data; name="directory"',
      '',
      directory,
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      'Content-Type: application/octet-stream',
      '',
      content,
      `--${boundary}--`,
      '',
    ].join('\r\n')
  );
  const req = Object.assign(new PassThrough(), {
    method: 'POST',
    query: {},
    headers: {
      'content-type': `multipart/form-data; boundary=${boundary}`,
      'content-length': String(body.length),
    },
  });
  req.end(body);
  const res: Record<string, any> = { statusCode: 200 };
  Object.assign(res, {
    status: vi.fn((code: number) => {
      res.statusCode = code;
      return res;
    }),
    json: vi.fn((json: unknown) => {
      res.body = json;
      return res;
    }),
  });
  const handler = createMediaHandler({
    cloud_name: 'test-cloud',
    api_key: 'test-key',
    api_secret: 'test-secret',
    authorized: async () => true,
  });
  await handler(req as never, res as never);
  return res;
};

const tempFolders = () =>
  fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('tina-upload-'));

describe('next-tinacms-cloudinary upload', () => {
  it('saves a free name as it is, without overwriting', async () => {
    const res = await upload('photo.jpg');

    expect(res.body.public_id).toBe('photo');
    expect(uploader.upload.mock.calls[0][1]).toMatchObject({
      use_filename: true,
      unique_filename: false,
      overwrite: false,
    });
    expect(api.resources).not.toHaveBeenCalled();
  });

  it.each([
    ['photo.jpg', ['photo'], 'photo-1'],
    ['photo.png', ['photo'], 'photo-1'],
    ['photo.v2.jpg', ['photo.v2'], 'photo.v2-1'],
    ['a+b.jpg', ['a_b'], 'a_b-1'],
    ['a+b.csv', ['a_b.csv'], 'a_b-1.csv'],
    ['a+b.csv', ['a_b.csv', 'a_b-1.csv'], 'a_b-2.csv'],
    ['photo.jpg', ['photo', 'photo-2', 'photo-1'], 'photo-3'],
  ])('saves %s beside %j as %s', async (name, held, saved) => {
    assets = new Set(held);

    const res = await upload(name);

    expect(res.body.public_id).toBe(saved);
    expect(res.body.existing).toBeUndefined();
    for (const [, options] of uploader.upload.mock.calls) {
      expect(options.overwrite).toBe(false);
    }
  });

  it('reads only the numbered names, not a folder of the same name', async () => {
    assets = new Set(['image', 'images/a']);

    await upload('image.jpg');

    expect(api.resources.mock.calls[0][0]).toMatchObject({
      type: 'upload',
      resource_type: 'image',
      prefix: 'image-',
      max_results: 500,
    });
  });

  it.each([
    ['a.jpg', 'R&D', 'R_D/a', 'R_D/a-1'],
    ['ä.jpg', '', 'Ã¤', 'Ã¤-1'],
  ])(
    'numbers the id Cloudinary gave %s',
    async (name, directory, id, saved) => {
      assets = new Set([id]);

      const res = await upload(name, { directory });

      expect(res.body.public_id).toBe(saved);
    }
  );

  it('answers 409 after five numbers turn out taken', async () => {
    uploader.upload.mockResolvedValue({
      public_id: 'photo',
      resource_type: 'image',
      existing: true,
    });

    const res = await upload('photo.jpg');

    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ message: "File already exists: 'photo.jpg'" });
    expect(uploader.upload).toHaveBeenCalledTimes(6);
  });

  it('answers with the reason when the ids cannot be read', async () => {
    assets = new Set(['photo']);
    api.resources.mockRejectedValue({
      error: { message: 'Rate Limit Exceeded', http_code: 420 },
    });

    const res = await upload('photo.jpg');

    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ message: 'Rate Limit Exceeded' });
    expect(written).toEqual([]);
  });

  it('uses a separate temp folder per upload', async () => {
    const before = tempFolders();

    await Promise.all(
      ['first', 'second'].map((content) => upload('photo.jpg', { content }))
    );

    expect(written.sort()).toEqual(['first', 'second']);
    expect(tempFolders()).toEqual(before);
  });

  it.each([
    ['a failed upload', 'photo.jpg', 500],
    ['a refused file', 'page.html', 415],
  ])(
    'uses a separate temp folder per upload, %s',
    async (_case, name, status) => {
      uploader.upload.mockRejectedValue(new Error('offline'));
      const before = tempFolders();

      const res = await upload(name);

      expect(res.statusCode).toBe(status);
      expect(tempFolders()).toEqual(before);
    }
  );
});
