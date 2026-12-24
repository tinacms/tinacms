import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMediaHandlers } from '../packages/next-tinacms-azure/src/handlers';

// next is a peer dependency the root tests cannot resolve.
vi.mock('next/server', () => ({ NextResponse: Response }));

afterEach(() => {
  vi.restoreAllMocks();
});

type Answer = { status: number; errorCode?: string; storedId?: string };

// A stand-in for blob storage, driven by the real SDK. `write` answers each
// PUT in turn and `head` answers the look at an existing blob.
const upload = async (
  write: (Answer | 'reset')[],
  head: Answer = { status: 200 }
) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const conditions: (string | undefined)[] = [];
  const methods: string[] = [];
  let sentId: string | undefined;
  const server = createServer((req, res) => {
    methods.push(req.method as string);
    if (req.method === 'PUT') {
      conditions.push(req.headers['if-none-match']);
      sentId = req.headers['x-ms-meta-tinaupload'] as string;
    }
    req.resume();
    req.on('end', () => {
      const answer =
        req.method === 'HEAD' ? head : (write.shift() as Answer | 'reset');
      if (answer === 'reset') {
        req.socket.destroy();
        return;
      }
      const { status, errorCode, storedId } = answer;
      const id = storedId === 'sent' ? sentId : storedId;
      res.writeHead(status, {
        'content-type': 'application/xml',
        ...(errorCode && { 'x-ms-error-code': errorCode }),
        ...(id && { 'x-ms-meta-tinaupload': id }),
      });
      res.end(errorCode && `<Error><Code>${errorCode}</Code></Error>`);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  const { port } = server.address() as AddressInfo;
  const handlers = createMediaHandlers({
    connectionString: `DefaultEndpointsProtocol=http;AccountName=a;AccountKey=aaaa;BlobEndpoint=http://127.0.0.1:${port}/a;`,
    containerName: 'media',
    authorized: async () => true,
  });
  const form = new FormData();
  form.append('file', new Blob(['hello']), 'photo.png');
  form.append('directory', '');
  form.append('filename', 'photo.png');
  const res = await handlers.POST(
    new Request('http://localhost/api/azure/media', {
      method: 'POST',
      body: form,
    }) as never
  );
  server.close();
  return { status: res.status, body: await res.json(), conditions, methods };
};

const taken = [
  { status: 409, errorCode: 'BlobAlreadyExists' },
  { status: 412, errorCode: 'ConditionNotMet' },
];

describe('next-tinacms-azure upload', () => {
  it('writes only if the name is free, without looking first', async () => {
    const { status, conditions, methods } = await upload([{ status: 201 }]);
    expect(status).toBe(200);
    expect(conditions).toEqual(['*']);
    expect(methods).toEqual(['PUT']);
  });

  it.each(
    taken.flatMap((answer) =>
      [undefined, 'another-upload'].map((storedId) => ({ ...answer, storedId }))
    )
  )(
    'refuses a taken name ($status $errorCode, stored id $storedId)',
    async ({ storedId, ...answer }) => {
      const { status, body } = await upload([answer], {
        status: 200,
        storedId,
      });
      expect(status).toBe(409);
      expect(body).toEqual({ message: "File already exists: 'photo.png'" });
    }
  );

  it.each(['reset' as const, { status: 500 }, { status: 503 }])(
    'reports a saved upload as saved when the SDK sends it again (%j)',
    async (lost) => {
      const { status, methods } = await upload([lost, taken[0]], {
        status: 200,
        storedId: 'sent',
      });
      expect(status).toBe(200);
      expect(methods).toEqual(['PUT', 'PUT', 'HEAD']);
    }
  );

  it('answers 500 when the taken name cannot be looked at', async () => {
    const { status, body } = await upload([taken[0]], {
      status: 403,
      errorCode: 'AuthorizationFailure',
    });
    expect(status).toBe(500);
    expect(body).toEqual({ message: 'Failed to upload file' });
  });

  it.each([
    [409, 'LeaseIdMissing'],
    [412, 'LeaseIdMissing'],
    [403, 'AuthorizationFailure'],
  ])('does not call %i %s a taken name', async (code, errorCode) => {
    const { status, body } = await upload([{ status: code, errorCode }]);
    expect(status).toBe(500);
    expect(body).toEqual({ message: 'Failed to upload file' });
  });
});
