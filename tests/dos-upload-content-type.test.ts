import fs from 'node:fs';
import os from 'node:os';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { S3Client } from '../packages/next-tinacms-dos/node_modules/@aws-sdk/client-s3';
import { createMediaHandler } from '../packages/next-tinacms-dos/src/handlers';

const boundary = 'tina-test-boundary';

afterEach(() => {
  vi.restoreAllMocks();
});

const awsError = (status: number) =>
  Object.assign(new Error('storage says no'), {
    $metadata: { httpStatusCode: status },
  });

type Command = { constructor: { name: string }; input: any };

const bucketWith =
  ({ lookup = 404, write = async (_input: any) => ({}) } = {}) =>
  async (command: Command) => {
    if (command.constructor.name !== 'HeadObjectCommand') {
      return write(command.input);
    }
    if (lookup !== 200) throw awsError(lookup);
    return {};
  };

// Sends a real multipart body through multer, so the part's Content-Type is the browser-declared type.
const upload = async (
  filename: string,
  declaredType: string,
  {
    content = '<html><script>alert(1)</script></html>',
    respond = bucketWith(),
  } = {}
) => {
  const send = vi
    .spyOn(S3Client.prototype, 'send')
    .mockImplementation(respond as never);
  const body = Buffer.from(
    [
      `--${boundary}`,
      'Content-Disposition: form-data; name="directory"',
      '',
      '',
      `--${boundary}`,
      `Content-Disposition: form-data; name="file"; filename="${filename}"`,
      `Content-Type: ${declaredType}`,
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
    send: vi.fn(() => res),
    end: vi.fn(() => res),
  });
  const handler = createMediaHandler({
    config: {
      region: 'us-east-1',
      endpoint: 'https://sgp1.digitaloceanspaces.com',
      credentials: { accessKeyId: 'a', secretAccessKey: 'b' },
    },
    bucket: 'media',
    authorized: async () => true,
  });
  await handler(req as never, res as never);
  return { res, send };
};

describe('next-tinacms-dos upload content type', () => {
  it.each(['text/html', 'image/svg+xml', 'multipart/x-mixed-replace'])(
    'refuses a .png declared as %s',
    async (declaredType) => {
      const { res, send } = await upload('photo.png', declaredType);
      expect(res.statusCode).toBe(415);
      expect(send).not.toHaveBeenCalled();
    }
  );

  it('stores the declared type when it is allowed', async () => {
    const { res, send } = await upload('photo.png', 'image/png');
    expect(res.statusCode).toBe(200);
    expect(send.mock.calls[1][0].input).toMatchObject({
      Key: 'photo.png',
      ContentType: 'image/png',
    });
  });

  it('stores a non-English filename as it was sent', async () => {
    const { res, send } = await upload('ä.jpg', 'image/jpeg');
    expect(res.statusCode).toBe(200);
    expect(send.mock.calls[1][0].input).toMatchObject({ Key: 'ä.jpg' });
    expect(res.body.filename).toBe('ä.jpg');
  });

  const puts = (send: { mock: { calls: unknown[][] } }) =>
    send.mock.calls
      .map(([command]) => command as Command)
      .filter((command) => command.constructor.name === 'PutObjectCommand');

  const tempFolders = () =>
    fs.readdirSync(os.tmpdir()).filter((n) => n.startsWith('tina-upload-'));

  it('refuses a key that exists and writes nothing', async () => {
    const { res, send } = await upload('photo.png', 'image/png', {
      respond: bucketWith({ lookup: 200 }),
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toEqual({ message: "File already exists: 'photo.png'" });
    expect(puts(send)).toEqual([]);
  });

  const unchecked =
    "Tina couldn't check whether this name is taken, so the file wasn't uploaded.";

  it.each([
    [
      'answers 403',
      bucketWith({ lookup: 403 }),
      `${unchecked} Ask the site's developer to check the DigitalOcean key's permissions.`,
    ],
    ['answers 500', bucketWith({ lookup: 500 }), unchecked],
    [
      'times out',
      async () => {
        throw Object.assign(new Error('storage says no'), {
          name: 'TimeoutError',
        });
      },
      unchecked,
    ],
  ])(
    'writes nothing when the lookup %s',
    async (_case, respond, message) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { res, send } = await upload('photo.png', 'image/png', { respond });
      expect(res.statusCode).toBe(500);
      expect(res.body).toEqual({ message });
      expect(puts(send)).toEqual([]);
    }
  );

  it('uses a separate temp folder per upload', async () => {
    const before = tempFolders();
    const stored: string[] = [];
    const respond = bucketWith({
      write: async ({ Body }) => {
        stored.push(String(Body));
        return {};
      },
    });
    await Promise.all(
      ['first', 'second'].map((content) =>
        upload('photo.png', 'image/png', { content, respond })
      )
    );
    expect(stored.sort()).toEqual(['first', 'second']);
    expect(tempFolders()).toEqual(before);
  });

  it('answers a failed write with a fixed message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { res } = await upload('photo.png', 'image/png', {
      respond: bucketWith({
        write: async () => {
          throw awsError(403);
        },
      }),
    });
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ message: 'Failed to upload file' });
  });

  it('leaves no temp folder when the write fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = tempFolders();
    const { res } = await upload('photo.png', 'image/png', {
      respond: bucketWith({
        write: async () => {
          throw awsError(500);
        },
      }),
    });
    expect(res.statusCode).toBe(500);
    expect(tempFolders()).toEqual(before);
  });
});
