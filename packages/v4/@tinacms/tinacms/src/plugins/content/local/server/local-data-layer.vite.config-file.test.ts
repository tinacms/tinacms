import { promises as fs } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { type ViteDevServer, createServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mcpClient } from '../../../../test/mcp-client';

const SRC = path.resolve(__dirname, '../../../..');

// A project laid out as packages/v4/examples/barebones: vite.config.ts bundles
// the Vite plugin through esbuild, and openTinaConfig loads tina/config.ts
// through Vite's SSR loader. So the plugin and the MCP server segment run in
// two module graphs, as under `vite dev`. The folder sits inside node_modules,
// so the bundled config resolves the package's dependencies.
const files = (root: string): Record<string, string> => ({
  'vite.config.ts': `import { fileURLToPath } from 'node:url';
import { openTinaConfig } from ${JSON.stringify(`${SRC}/codegen/load-config.ts`)};
import { tinaLocalDataLayerVitePlugin } from ${JSON.stringify(`${SRC}/plugins/content/local/server/local-data-layer.vite.ts`)};
const opened = await openTinaConfig(fileURLToPath(new URL('./tina/config.ts', import.meta.url)));
export default {
  plugins: [tinaLocalDataLayerVitePlugin({ rootDir: ${JSON.stringify(root)}, config: opened.config })],
};
`,
  'tina/config.ts': `import { defineConfig, localContentPlugin, mcpPlugin } from ${JSON.stringify(`${SRC}/index.ts`)};
export default defineConfig({
  plugins: [localContentPlugin(), mcpPlugin()],
  schema: {
    collections: [
      {
        name: 'post',
        path: 'content/posts',
        format: 'md',
        fields: [{ type: 'string', name: 'title', validators: [{ name: 'required' }] }],
      },
    ],
  },
});
`,
  'content/posts/a.md': '---\ntitle: Alpha\n---\n',
});

let root: string;
let vite: ViteDevServer;
let server: http.Server;
let url: string;

beforeAll(async () => {
  root = await fs.mkdtemp(
    path.resolve(SRC, '../node_modules/.tina-config-file-test-')
  );
  for (const [file, text] of Object.entries(files(root))) {
    await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await fs.writeFile(path.join(root, file), text);
  }
  vite = await createServer({
    root,
    configFile: path.join(root, 'vite.config.ts'),
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
  });
  server = http.createServer(vite.middlewares);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://localhost:${(server.address() as AddressInfo).port}/api/tina/mcp`;
}, 60_000);

afterAll(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await vite?.close();
  await fs.rm(root, { recursive: true, force: true });
});

// Over a socket with node:http, as a real client sends it.
const send = (request: Request): Promise<Response> =>
  new Promise((resolve, reject) => {
    void request.text().then((body) => {
      const target = new URL(request.url);
      const outgoing = http.request(
        {
          host: '127.0.0.1',
          port: target.port,
          path: target.pathname,
          method: request.method,
          headers: {
            ...Object.fromEntries(request.headers),
            host: target.host,
          },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('end', () =>
            resolve(
              new Response(Buffer.concat(chunks).toString('utf8'), {
                status: incoming.statusCode,
                headers: {
                  'content-type': String(
                    incoming.headers['content-type'] ?? ''
                  ),
                },
              })
            )
          );
        }
      );
      outgoing.on('error', reject);
      outgoing.end(body);
    }, reject);
  });

describe('the MCP tools under a vite.config.ts that loads tina/config.ts', () => {
  it('keeps op error codes across the two module graphs', async () => {
    const client = mcpClient(send, url);
    expect(
      await client.callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { title: null },
      })
    ).toMatchObject({
      isError: true,
      value: {
        code: 'validation',
        fieldErrors: { title: [expect.any(String)] },
      },
    });
    expect(
      await client.callTool('create_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        value: { title: 'Again' },
      })
    ).toMatchObject({ isError: true, value: { code: 'name-taken' } });
    expect(
      await client.callTool('get_document', {
        collection: 'post',
        path: '../outside.md',
      })
    ).toMatchObject({ isError: true, value: { code: 'write-refused' } });
    expect(
      await client.callTool('get_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        branch: 'main',
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'invalid-input',
        message: 'This project has no branches.',
      },
    });
    expect(
      await client.callTool('list_documents', {
        collection: 'post',
        cursor: 'forged',
      })
    ).toMatchObject({ isError: true, value: { code: 'validation' } });
  });
});
