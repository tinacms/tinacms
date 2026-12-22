import { promises as fs } from 'node:fs';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type ViteDevServer, createServer } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { asResolvedConfig } from '../../../../config';
import {
  defineHook,
  defineHooksPlugin,
  defineServerHook,
} from '../../../../core/form/hooks';
import { MAX_REQUEST_BODY_BYTES } from '../../../../core/request-body';
import { type PluginManifest, definePlugin } from '../../../../core/plugin';
import type { CollectionSchema } from '../../../../core/schema/types';
import { defineServerPlugin, publicRoute, toUserId } from '../../../../server';
import { isRpcError } from '../../../../rpc/proxy';
import { mcpClient, mcpRequest } from '../../../../test/mcp-client';
import { mcpPlugin } from '../../../mcp/mcp.plugin';
import { tinaCloud } from '../../../tinacloud/tinacloud.plugin';
import coreValidatorsPlugin from '../../../validators/core-validators.plugin';
import { localContentPlugin } from '../local-content.plugin';
import { tinaLocalDataLayerVitePlugin } from './local-data-layer.vite';

vi.mock('../graphql/graphql-pipeline', () => ({
  createGraphQLPipeline: vi.fn(),
}));

vi.mock('../../../../cli/commands/codegen', () => ({
  runCodegen: vi.fn(async () => ({ outcome: 'unchanged', admin: [] })),
}));

const collections: CollectionSchema[] = [
  {
    name: 'post',
    path: 'content/posts',
    format: 'md',
    hooks: [{ name: 'hold' }],
    fields: [
      { type: 'string', name: 'title', validators: [{ name: 'required' }] },
      { type: 'string', name: 'summary' },
      { type: 'string', name: 'legacyId', hidden: true },
    ],
  },
  {
    name: 'vanishing',
    path: 'content/vanishing',
    format: 'md',
    hooks: [{ name: 'vanish' }],
    fields: [
      { type: 'string', name: 'title' },
      { type: 'string', name: 'summary' },
    ],
  },
  {
    name: 'locked',
    path: 'content/locked',
    format: 'md',
    allowedActions: { canCreate: false },
    fields: [{ type: 'string', name: 'title' }],
  },
];

const roles: Record<string, string[]> = {
  'editor-token': ['editor'],
  'saver-token': ['saver'],
  'viewer-token': ['viewer'],
};

const authPlugin = definePlugin({
  name: 'test:auth',
  provides: ['auth'],
  auth: { authorizationServer: 'https://auth.example.com' },
  server: async () => ({
    default: defineServerPlugin({
      getSession: async (request: Request) => {
        const token = /^Bearer (\S+)$/i.exec(
          request.headers.get('authorization') ?? ''
        )?.[1];
        const granted = token ? roles[token] : undefined;
        return granted
          ? { identity: { id: toUserId(String(token)) }, roles: granted }
          : null;
      },
      rolePermissions: async (role: string) =>
        role === 'editor'
          ? ['content:save', 'content:create', 'content:read']
          : role === 'saver'
            ? ['content:save', 'content:read']
            : [],
    }),
  }),
});

// A route that reports what its caller sees: whether `as()` gave a caller,
// and the code of an empty `content/list` call.
const probePlugin = definePlugin({
  name: 'test:probe',
  routes: ['probe'],
  server: async () => ({
    default: defineServerPlugin({
      routes: {
        probe: publicRoute(async (request, route) => {
          const caller = await route.as<{
            content: { list: () => Promise<unknown> };
          }>(request);
          if (!caller) return Response.json({ caller: false });
          try {
            await caller.server.content.list();
            return Response.json({ caller: true, code: null });
          } catch (cause) {
            return Response.json({
              caller: true,
              code: isRpcError(cause) ? cause.code : 'not-rpc',
            });
          }
        }),
      },
    }),
  }),
});

let rootDir: string;

// Deletes the document between the tool's read and its write, as an editor
// who deletes it in the admin during the call does.
// The next save of a post waits for this, when it is set.
let holdNextSave: Promise<void> | undefined;
let saveStarted = 0;

const vanishingHooks = defineHooksPlugin('test:vanish', [
  defineHook('hold', {
    server: async () => ({
      default: defineServerHook(() => ({
        beforeSave: async (document) => {
          saveStarted += 1;
          const hold = holdNextSave;
          holdNextSave = undefined;
          if (hold) await hold;
          return document;
        },
      })),
    }),
  }),
  defineHook('vanish', {
    server: async () => ({
      default: defineServerHook(() => ({
        beforeSave: async (document) => {
          await fs.rm(path.join(rootDir, 'content/vanishing/gone.md'));
          return document;
        },
      })),
    }),
  }),
]);
let vite: ViteDevServer | undefined;
let server: http.Server | https.Server | undefined;
let serverCert: https.ServerOptions['cert'];

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(tmpdir(), 'tina-vite-mcp-'));
  await fs.mkdir(path.join(rootDir, 'content/posts'), { recursive: true });
  await fs.mkdir(path.join(rootDir, 'content/locked'), { recursive: true });
  await fs.mkdir(path.join(rootDir, 'content/vanishing'), { recursive: true });
  await fs.writeFile(
    path.join(rootDir, 'content/vanishing/gone.md'),
    '---\ntitle: Gone\n---\n'
  );
  await fs.mkdir(path.join(rootDir, 'content/other'), { recursive: true });
  await fs.writeFile(
    path.join(rootDir, 'content/posts/a.md'),
    '---\ntitle: Alpha\nlegacyId: L1\n---\n'
  );
  await fs.writeFile(
    path.join(rootDir, 'content/locked/l.md'),
    '---\ntitle: Locked\n---\n'
  );
  await fs.writeFile(
    path.join(rootDir, 'content/other/secret.md'),
    '---\ntitle: Secret\n---\n'
  );
});

afterEach(async () => {
  await new Promise((resolve) => server?.close(resolve));
  await vite?.close();
  server = undefined;
  serverCert = undefined;
  vite = undefined;
  await fs.rm(rootDir, { recursive: true, force: true });
});

// A real Vite dev server, so the middlewares run as `vite dev` runs them.
const startVite = async (
  plugins: PluginManifest[],
  tls?: https.ServerOptions
): Promise<string> => {
  vite = await createServer({
    root: rootDir,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    plugins: [
      tinaLocalDataLayerVitePlugin({
        rootDir,
        config: asResolvedConfig({
          plugins: [
            coreValidatorsPlugin,
            vanishingHooks,
            ...plugins,
            mcpPlugin(),
          ],
          schema: { collections },
          build: { publicFolder: 'public', outputFolder: 'admin' },
        }),
      }),
    ],
  });
  const listening = tls
    ? https.createServer(tls, vite.middlewares)
    : http.createServer(vite.middlewares);
  server = listening;
  serverCert = tls?.cert;
  await new Promise<void>((resolve) =>
    listening.listen(0, '127.0.0.1', resolve)
  );
  return `${tls ? 'https' : 'http'}://localhost:${(listening.address() as AddressInfo).port}/api/tina/mcp`;
};

// Sends over a real socket. happy-dom's fetch drops forbidden headers, so
// `Host` and `Origin` go through node:http.
const send = (
  request: Request,
  extraHeaders: Record<string, string> = {}
): Promise<Response> =>
  new Promise((resolve, reject) => {
    void request.arrayBuffer().then((body) => {
      const url = new URL(request.url);
      const transport = url.protocol === 'https:' ? https : http;
      const outgoing = transport.request(
        {
          ca: serverCert,
          servername: 'localhost',
          host: '127.0.0.1',
          port: url.port,
          path: `${url.pathname}${url.search}`,
          method: request.method,
          headers: {
            ...Object.fromEntries(request.headers),
            host: url.host,
            ...extraHeaders,
          },
        },
        (incoming) => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('end', () => {
            const headers = new Headers();
            for (const [name, value] of Object.entries(incoming.headers)) {
              if (typeof value === 'string') headers.set(name, value);
            }
            resolve(
              new Response(Buffer.concat(chunks).toString('utf8'), {
                status: incoming.statusCode,
                headers,
              })
            );
          });
        }
      );
      outgoing.on('error', reject);
      outgoing.end(Buffer.from(body));
    }, reject);
  });

const readPost = (name: string) =>
  fs.readFile(path.join(rootDir, 'content/posts', name), 'utf8');

describe('the MCP route on the local Data Layer with no auth plugin', () => {
  it('runs every tool with no sign-in', async () => {
    const url = await startVite([localContentPlugin()]);
    const client = mcpClient(send, url);
    expect((await client.callTool('list_collections')).isError).toBe(false);
    expect(
      await client.callTool('list_documents', { collection: 'post' })
    ).toMatchObject({
      isError: false,
      value: { documents: [{ path: 'content/posts/a.md', title: 'Alpha' }] },
    });
    expect(
      await client.callTool('get_document', {
        collection: 'post',
        path: 'content/posts/a.md',
      })
    ).toEqual({
      isError: false,
      value: {
        path: 'content/posts/a.md',
        value: { title: 'Alpha', legacyId: 'L1' },
        version: expect.any(String),
      },
    });
    expect(
      await client.callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { summary: 'Changed' },
      })
    ).toEqual({
      isError: false,
      value: {
        path: 'content/posts/a.md',
        hookWarnings: [],
        version: expect.any(String),
      },
    });
    const saved = await readPost('a.md');
    expect(saved).toContain('title: Alpha');
    expect(saved).toContain('legacyId: L1');
    expect(saved).toContain('summary: Changed');
    expect(
      await client.callTool('create_document', {
        collection: 'post',
        path: 'content/posts/new.md',
        value: { title: 'New' },
      })
    ).toEqual({
      isError: false,
      value: {
        path: 'content/posts/new.md',
        hookWarnings: [],
        version: expect.any(String),
      },
    });
    expect(await readPost('new.md')).toContain('title: New');
  });

  it('never answers 401 and serves no metadata', async () => {
    const url = await startVite([localContentPlugin()]);
    expect((await send(mcpRequest(url, { method: 'tools/list' }))).status).toBe(
      200
    );
    expect(
      (await send(new Request(`${url}/.well-known/oauth-protected-resource`)))
        .status
    ).toBe(404);
  });

  it('refuses a non-loopback Host with 403 before the route runs', async () => {
    const url = await startVite([localContentPlugin()]);
    const response = await send(mcpRequest(url, { method: 'tools/list' }), {
      host: 'rebound.example',
    });
    expect(response.status).toBe(403);
  });

  it('ignores malformed request paths in the MCP route', async () => {
    const url = await startVite([localContentPlugin()]);
    const { port } = new URL(url);
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const status = await new Promise<number | undefined>((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port, path: '//' }, (incoming) => {
          incoming.resume();
          resolve(incoming.statusCode);
        })
        .on('error', reject);
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    process.off('unhandledRejection', unhandled);
    expect(status).toBeDefined();
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('refuses a foreign Origin with 403', async () => {
    const url = await startVite([localContentPlugin()]);
    const response = await send(mcpRequest(url, { method: 'tools/list' }), {
      origin: 'https://evil.example',
    });
    expect(response.status).toBe(403);
  });

  it('answers not-found for an update to a missing path and creates no file', async () => {
    const url = await startVite([localContentPlugin()]);
    expect(
      await mcpClient(send, url).callTool('update_document', {
        collection: 'post',
        path: 'content/posts/missing.md',
        values: { title: 'X' },
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'not-found',
        message: 'No document at "content/posts/missing.md".',
      },
    });
    await expect(readPost('missing.md')).rejects.toThrow();
  });

  it.each([
    ['with no auth plugin', [], undefined],
    ['for a session that may create', [authPlugin], 'editor-token'],
  ])(
    'never re-creates a document deleted during update_document, %s',
    async (_name, extra, token) => {
      const url = await startVite([...extra, localContentPlugin()]);
      const outcome = await mcpClient(send, url, token).callTool(
        'update_document',
        {
          collection: 'vanishing',
          path: 'content/vanishing/gone.md',
          values: { summary: 'x' },
        }
      );
      expect(outcome).toMatchObject({
        isError: true,
        value: { code: 'not-found' },
      });
      await expect(
        fs.readFile(path.join(rootDir, 'content/vanishing/gone.md'), 'utf8')
      ).rejects.toThrow();
    }
  );

  it('refuses a path outside the collection folder and reads no file', async () => {
    const url = await startVite([localContentPlugin()]);
    const client = mcpClient(send, url);
    for (const outside of [
      'content/other/secret.md',
      '../other/secret.md',
      `${rootDir}/content/other/secret.md`,
    ]) {
      const outcome = await client.callTool('get_document', {
        collection: 'post',
        path: outside,
      });
      expect(outcome).toMatchObject({
        isError: true,
        value: { code: 'write-refused' },
      });
      expect(JSON.stringify(outcome)).not.toContain('Secret');
    }
    const encoded = await client.callTool('get_document', {
      collection: 'post',
      path: 'content/posts/%2e%2e/other/secret.md',
    });
    expect(encoded).toMatchObject({
      isError: true,
      value: { code: 'not-found' },
    });
    expect(JSON.stringify(encoded)).not.toContain('Secret');
  });

  it('answers invalid-input for a branch', async () => {
    const url = await startVite([localContentPlugin()]);
    expect(
      await mcpClient(send, url).callTool('get_document', {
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
  });

  it('answers forbidden for create on a canCreate: false collection, and name-taken for an existing path', async () => {
    const url = await startVite([localContentPlugin()]);
    const client = mcpClient(send, url);
    expect(
      await client.callTool('create_document', {
        collection: 'locked',
        path: 'content/locked/n.md',
        value: { title: 'N' },
      })
    ).toMatchObject({ isError: true, value: { code: 'forbidden' } });
    expect(
      await client.callTool('create_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        value: { title: 'Over' },
      })
    ).toMatchObject({ isError: true, value: { code: 'name-taken' } });
    expect(await readPost('a.md')).toContain('title: Alpha');
  });

  it('answers 413 body-too-large for a body over the limit', async () => {
    const url = await startVite([localContentPlugin()]);
    const response = await send(
      new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: 'x'.repeat(MAX_REQUEST_BODY_BYTES + 1),
      })
    );
    expect(response.status).toBe(413);
    expect(await response.json()).toMatchObject({
      error: { code: 'body-too-large' },
    });
  });
});

describe('the local route host: round 2 checks', () => {
  const probe = (url: string, headers: Record<string, string> = {}) =>
    send(
      new Request(url.replace('/mcp', '/probe'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
      })
    );

  it('reads an op with no body as no input, as the RPC handler does', async () => {
    const url = await startVite([localContentPlugin(), probePlugin]);
    expect(await (await probe(url)).json()).toEqual({
      caller: true,
      code: 'invalid-input',
    });
  });

  it('gives no caller to a request with no bearer token, even when getSession accepts it', async () => {
    const cookieAuth = definePlugin({
      name: 'test:cookie-auth',
      provides: ['auth'],
      server: async () => ({
        default: defineServerPlugin({
          getSession: async () => ({
            identity: { id: toUserId('cook') },
            roles: ['editor'],
          }),
        }),
      }),
    });
    const url = await startVite([
      cookieAuth,
      localContentPlugin(),
      probePlugin,
    ]);
    expect(await (await probe(url, { cookie: 'sid=1' })).json()).toEqual({
      caller: false,
    });
    expect(
      await (await probe(url, { authorization: 'Bearer any' })).json()
    ).toMatchObject({ caller: true });
  });

  it('refuses a request a browser marks cross-site', async () => {
    const url = await startVite([localContentPlugin()]);
    const response = await send(mcpRequest(url, { method: 'tools/list' }), {
      'sec-fetch-site': 'cross-site',
    });
    expect(response.status).toBe(403);
  });
});

describe('update_document under Vite, two calls at once', () => {
  it('applies both calls on one document, spelled two ways', async () => {
    const url = await startVite([localContentPlugin()]);
    const client = mcpClient(send, url);
    let release: () => void = () => {};
    holdNextSave = new Promise<void>((resolve) => {
      release = resolve;
    });
    saveStarted = 0;
    const first = client.callTool('update_document', {
      collection: 'post',
      path: 'content/posts/a.md',
      values: { title: 'Held' },
    });
    await vi.waitFor(() => expect(saveStarted).toBe(1));
    const second = client.callTool('update_document', {
      collection: 'post',
      path: './content/posts/a.md',
      values: { summary: 'Queued' },
    });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(saveStarted).toBe(1);
    release();
    expect((await first).isError).toBe(false);
    expect((await second).isError).toBe(false);
    const saved = await readPost('a.md');
    expect(saved).toContain('title: Held');
    expect(saved).toContain('summary: Queued');
  });
});

describe('the MCP route on the local Data Layer with an auth plugin', () => {
  it('answers 401 with no token and invalid_token for a refused one', async () => {
    const url = await startVite([authPlugin, localContentPlugin()]);
    expect((await send(mcpRequest(url, { method: 'tools/list' }))).status).toBe(
      401
    );
    const refused = await send(
      mcpRequest(url, { method: 'tools/list' }, { token: 'nobody' })
    );
    expect(refused.status).toBe(401);
    expect(refused.headers.get('www-authenticate')).toContain(
      'error="invalid_token"'
    );
  });

  it('names the https URL of the MCP route when the Vite server uses TLS', async () => {
    const certDir = await fs.mkdtemp(path.join(tmpdir(), 'tina-vite-tls-'));
    try {
      execFileSync(
        'openssl',
        [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-days',
          '1',
          '-subj',
          '/CN=localhost',
          '-addext',
          'subjectAltName=DNS:localhost',
          '-keyout',
          path.join(certDir, 'key.pem'),
          '-out',
          path.join(certDir, 'cert.pem'),
        ],
        { stdio: 'ignore' }
      );
      const url = await startVite([authPlugin, localContentPlugin()], {
        key: await fs.readFile(path.join(certDir, 'key.pem')),
        cert: await fs.readFile(path.join(certDir, 'cert.pem')),
      });
      const response = await send(mcpRequest(url, { method: 'tools/list' }));
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toContain(
        `resource_metadata="${url}/.well-known/oauth-protected-resource"`
      );
    } finally {
      await fs.rm(certDir, { recursive: true, force: true });
    }
  });

  it('gates each tool as the HTTP routes gate the same session', async () => {
    const url = await startVite([authPlugin, localContentPlugin()]);
    const write = (token: string) =>
      mcpClient(send, url, token).callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { summary: token },
      });
    const create = (token: string, name: string) =>
      mcpClient(send, url, token).callTool('create_document', {
        collection: 'post',
        path: `content/posts/${name}.md`,
        value: { title: name },
      });
    const httpSave = (
      token: string,
      op: 'update' | 'create',
      body: Record<string, unknown>
    ) =>
      send(
        new Request(url.replace('/mcp', `/content/${op}`), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(body),
        })
      );

    expect(await write('viewer-token')).toMatchObject({
      isError: true,
      value: { code: 'forbidden' },
    });
    expect(
      (
        await httpSave('viewer-token', 'update', {
          collection: 'post',
          path: 'content/posts/a.md',
          value: { title: 'x' },
        })
      ).status
    ).toBe(403);
    expect(await create('saver-token', 'by-saver')).toMatchObject({
      isError: true,
      value: { code: 'forbidden' },
    });
    expect(
      (
        await httpSave('saver-token', 'create', {
          collection: 'post',
          path: 'content/posts/by-saver.md',
          value: { title: 'x' },
        })
      ).status
    ).toBe(403);
    await expect(readPost('by-saver.md')).rejects.toThrow();
    expect(await readPost('a.md')).not.toContain('summary');

    expect((await write('editor-token')).isError).toBe(false);
    expect((await create('editor-token', 'by-editor')).isError).toBe(false);
    expect(await readPost('by-editor.md')).toContain('title: by-editor');
  });

  it('holds the content provider requires permission on reads', async () => {
    const guarded = definePlugin({
      ...localContentPlugin(),
      requires: { permission: 'content:read' },
    });
    const url = await startVite([authPlugin, guarded]);
    expect(
      await mcpClient(send, url, 'viewer-token').callTool('get_document', {
        collection: 'post',
        path: 'content/posts/a.md',
      })
    ).toMatchObject({ isError: true, value: { code: 'forbidden' } });
    expect(
      (
        await mcpClient(send, url, 'saver-token').callTool('get_document', {
          collection: 'post',
          path: 'content/posts/a.md',
        })
      ).isError
    ).toBe(false);
  });
});

describe('the MCP route under Vite with a remote content provider', () => {
  it('answers 503 route-needs-backend and touches no local file', async () => {
    const url = await startVite([tinaCloud({ clientId: 'abc' })]);
    const response = await send(
      mcpRequest(url, { method: 'tools/list' }, { token: 'editor-token' })
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: {
        code: 'route-needs-backend',
        message:
          'This route needs the site server for this content provider. Mount the Tina handler on your site server.',
      },
    });
  });
});

describe('a save with a baseRef under Vite', () => {
  const PATH = 'content/posts/a.md';

  const start = async () => {
    const url = await startVite([localContentPlugin()]);
    const client = mcpClient(send, url);
    // `post` has a server hook, so it saves through the route. `locked` has
    // none, so it saves through the content endpoint.
    const post = async (
      target: 'endpoint' | 'route',
      body: Record<string, unknown>
    ) => {
      const response = await send(
        new Request(
          url.replace(
            '/mcp',
            target === 'route' ? '/content/update' : '/content'
          ),
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(
              target === 'route' ? body : { op: 'update', ...body }
            ),
          }
        )
      );
      return { status: response.status, body: await response.json() };
    };
    return { client, post };
  };

  const saves = [
    ['endpoint', 'locked', 'content/locked/l.md'],
    ['route', 'post', PATH],
  ] as const;

  it.each(saves)(
    'is checked on the content %s',
    async (target, collection, path_) => {
      const { client, post } = await start();
      const read = await client.callTool('get_document', {
        collection,
        path: path_,
      });
      const baseRef = (read.value as { version: string }).version;
      const save = (title: string, extra: Record<string, unknown>) =>
        post(target, {
          collection,
          path: path_,
          value: { title },
          ...extra,
        });
      const onDisk = () => fs.readFile(path.join(rootDir, path_), 'utf8');
      const before = await onDisk();

      for (const invalid of ['', null, 1]) {
        const refused = await save('Bad', { baseRef: invalid });
        expect(refused.status).toBeGreaterThanOrEqual(400);
        expect(refused.status).toBeLessThan(500);
        expect(JSON.stringify(refused.body)).toContain('invalid-input');
      }
      expect((await save('Stale', { baseRef: 'old' })).status).toBe(409);
      expect(await onDisk()).toBe(before);

      const saved = await save('Good', { baseRef });
      expect(saved.status).toBe(200);
      expect(JSON.stringify(saved.body)).toMatch(/"version":"[0-9a-f]{64}"/);

      await fs.rm(path.join(rootDir, path_));
      const gone = await save('Again', { baseRef });
      expect(JSON.stringify(gone.body)).toContain('not-found');
      await expect(onDisk()).rejects.toThrow();
    }
  );

  it('refuses the second update_document from one version', async () => {
    const { client } = await start();
    const read = await client.callTool('get_document', {
      collection: 'post',
      path: PATH,
    });
    const baseRef = (read.value as { version: string }).version;
    const update = (title: string) =>
      client.callTool('update_document', {
        collection: 'post',
        path: PATH,
        values: { title },
        baseRef,
      });
    const [first, second] = await Promise.all([
      update('First'),
      update('Second'),
    ]);
    expect(first.isError).toBe(false);
    expect(second).toMatchObject({
      isError: true,
      value: { code: 'conflict' },
    });
    expect(await readPost('a.md')).toContain('title: First');
    expect(
      await client.callTool('update_document', {
        collection: 'post',
        path: PATH,
        values: { title: 'Third' },
        baseRef: (first.value as { version: string }).version,
      })
    ).toMatchObject({ isError: false });
  });
});
