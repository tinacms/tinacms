import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inspect } from 'node:util';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const apiKey = 'fake-key-value';
const apiSecret = 'fake-secret-value';

let failingPath: string;

const server = createServer((req, res) => {
  const fails = req.url?.includes(failingPath);
  res.writeHead(fails ? 401 : 200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify(
      fails ? { error: { message: 'fake failure' } } : { resources: [] }
    )
  );
});

type Handlers =
  typeof import('../packages/next-tinacms-cloudinary/src/handlers');

let handler: ReturnType<Handlers['createMediaHandler']>;

beforeAll(async () => {
  await once(server.listen(0, '127.0.0.1'), 'listening');
  const { port } = server.address() as AddressInfo;
  // The SDK picks http or https once, when it is first loaded.
  vi.stubEnv(
    'CLOUDINARY_URL',
    `cloudinary://test:test@test-cloud?upload_prefix=http://127.0.0.1:${port}`
  );
  const { createMediaHandler } = await import(
    '../packages/next-tinacms-cloudinary/src/handlers'
  );
  const config = {
    cloud_name: 'test-cloud',
    api_key: apiKey,
    api_secret: apiSecret,
    authorized: async () => true,
    hide_sensitive: false,
  };
  handler = createMediaHandler(config);
});

afterAll(() => {
  vi.unstubAllEnvs();
  server.close();
});

describe('listMedia output', () => {
  it.each([
    ['listing', 'search'],
    ['folder listing', 'folders'],
  ])('logs a failed %s', async (_, path) => {
    failingPath = path;
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = { status: vi.fn(), json: vi.fn() };

    await handler({ method: 'GET', query: {} } as never, res as never);

    const output = inspect([...log.mock.calls, ...error.mock.calls], {
      depth: 20,
    });
    log.mockRestore();
    error.mockRestore();

    expect(res.status).toHaveBeenCalledWith(500);
    expect(output).toContain('fake failure');
    expect(output).not.toContain(apiKey);
    expect(output).not.toContain(apiSecret);
    expect(output).not.toContain(
      Buffer.from(`${apiKey}:${apiSecret}`).toString('base64')
    );
  });
});
