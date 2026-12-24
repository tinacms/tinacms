import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMediaHandlers } from '../packages/next-tinacms-azure/src/handlers';

// next is a peer dependency the root tests cannot resolve.
vi.mock('next/server', () => ({ NextResponse: Response }));

afterEach(() => {
  vi.restoreAllMocks();
});

// The real storage SDK talks to a stand-in that answers the write as Azure does.
const upload = async (status: number, errorCode?: string) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const conditions: (string | undefined)[] = [];
  const server = createServer((req, res) => {
    conditions.push(req.headers['if-none-match']);
    req.resume();
    req.on('end', () => {
      res.writeHead(status, {
        'content-type': 'application/xml',
        ...(errorCode && { 'x-ms-error-code': errorCode }),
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
  return { status: res.status, body: await res.json(), conditions };
};

describe('next-tinacms-azure upload', () => {
  it('writes only if the name is free', async () => {
    const { status, conditions } = await upload(201);
    expect(status).toBe(200);
    expect(conditions).toEqual(['*']);
  });

  it.each([
    [409, 'BlobAlreadyExists'],
    [412, 'ConditionNotMet'],
  ])('refuses a taken name (%i %s)', async (code, errorCode) => {
    const { status, body } = await upload(code, errorCode);
    expect(status).toBe(409);
    expect(body).toEqual({ message: "File already exists: 'photo.png'" });
  });

  it.each([
    [409, 'LeaseIdMissing'],
    [412, 'LeaseIdMissing'],
    [403, 'AuthorizationFailure'],
  ])('does not call %i %s a taken name', async (code, errorCode) => {
    const { status, body } = await upload(code, errorCode);
    expect(status).toBe(500);
    expect(body).toEqual({ message: 'Failed to upload file' });
  });
});
