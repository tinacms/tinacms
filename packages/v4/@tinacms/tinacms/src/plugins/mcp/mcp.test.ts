import { OAuthProtectedResourceMetadataSchema } from '@modelcontextprotocol/sdk/shared/auth.js';
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { TinaSchema } from '../../config';
import {
  type ContentSaveInput,
  type DocumentConnection,
  type DocumentEntry,
  type ListQuery,
  ProviderRefusalError,
} from '../../core/content/contract';
import { queryDocuments } from '../../core/content/list-query';
import { defineHook, defineHooksPlugin } from '../../core/form/hooks';
import { definePlugin, type PluginManifest } from '../../core/plugin';
import { MAX_REQUEST_BODY_BYTES } from '../../core/request-body';
import type { TinaDocument } from '../../core/schema/types';
import { createRpcHandler } from '../../rpc/handler';
import {
  defineServerHook,
  defineServerPlugin,
  reject,
  requestContext,
  type Session,
  toUserId,
} from '../../server';
import { mcpClient, mcpRequest } from '../../test/mcp-client';
import type { TinaCloudContentServer } from '../tinacloud/content/tinacloud-content.server';
import coreValidatorsPlugin from '../validators/core-validators.plugin';
import type { McpContentOps } from './content-ops';
import { mcpPlugin } from './mcp.plugin';

const AUTHORIZATION_SERVER = 'https://auth.example.com';
const MCP_URL = 'https://site.example/api/tina/mcp';
const METADATA_URL = `${MCP_URL}/.well-known/oauth-protected-resource`;

const sessions: Record<string, Session> = {
  'editor-token': { identity: { id: toUserId('eli') }, roles: ['editor'] },
  'viewer-token': { identity: { id: toUserId('vic') }, roles: ['viewer'] },
  'reader-token': { identity: { id: toUserId('rea') }, roles: ['reader'] },
};

const getSession = vi.fn(async (request: Request) => {
  const token = /^Bearer (\S+)$/i.exec(
    request.headers.get('authorization') ?? ''
  )?.[1];
  return (token && sessions[token]) || null;
});

const authPlugin = (
  authorizationServer: string | undefined = AUTHORIZATION_SERVER
) =>
  definePlugin({
    name: 'test-auth',
    provides: ['auth'],
    ...(authorizationServer ? { auth: { authorizationServer } } : {}),
    server: async () => ({
      default: defineServerPlugin({
        getSession,
        rolePermissions: async (role: string) =>
          role === 'editor'
            ? ['content:save', 'content:create', 'content:read']
            : role === 'reader'
              ? ['content:read']
              : [],
      }),
    }),
  });

const NOW = '2026-11-30T00:00:00.000Z';

const seed = (): Map<string, TinaDocument> =>
  new Map(
    [
      [
        'a',
        { title: 'Alpha', legacyId: 'L1', seo: { title: 'S' }, tags: ['x'] },
      ],
      ['b', { title: 'Bravo' }],
      ['c', { title: 'Charlie' }],
      ['d', { title: 'Delta' }],
      ['e', { title: 'Echo' }],
    ].map(([name, value]) => [
      `content/posts/${name}.md`,
      value as TinaDocument,
    ])
  );

let files = seed();
const writes = vi.fn();
let seenAuthorization: (string | null)[] = [];

const contentServer = {
  get: async ({
    path,
  }: {
    collection: string;
    path: string;
    branch?: string;
  }) => {
    seenAuthorization.push(
      requestContext().request.headers.get('authorization')
    );
    const document = files.get(path);
    return document ? { path, document: structuredClone(document) } : null;
  },
  list: async ({
    query,
  }: {
    collection: string;
    query?: ListQuery;
    branch?: string;
  }) =>
    queryDocuments({
      summaries: [...files].map(([path, value]) => ({
        path,
        title: String(value.title),
        updatedAt: NOW,
      })),
      root: 'content/posts',
      query,
    }),
  update: async ({ path, value }: ContentSaveInput) => {
    writes(path, value);
    files.set(path, value);
    return { path, document: value };
  },
  explode: async () => {
    throw new Error('secret internals');
  },
};

const contentPlugin = (requires?: string) =>
  definePlugin({
    name: 'test-content',
    provides: ['content'],
    ...(requires ? { requires: { permission: requires } } : {}),
    server: async () => ({ default: defineServerPlugin(contentServer) }),
  });

const hooksPlugin = defineHooksPlugin('test:hooks', [
  defineHook('noPublish', {
    server: async () => ({
      default: defineServerHook(() => ({
        beforeSave: (document) => {
          if (document.status === 'published')
            reject('Only admins can publish');
          return document;
        },
        afterSave: () => {
          throw new Error('audit is down');
        },
      })),
    }),
  }),
  defineHook('clientOnly', {
    client: () => ({
      beforeSave: () => {
        throw new Error('the client hook must not run');
      },
    }),
  }),
]);

const schema: TinaSchema = {
  collections: [
    {
      name: 'post',
      label: 'Posts',
      path: 'content/posts',
      format: 'md',
      hooks: [{ name: 'noPublish' }, { name: 'clientOnly' }],
      fields: [
        {
          type: 'string',
          name: 'title',
          label: 'Title',
          validators: [{ name: 'required' }],
        },
        { type: 'string', name: 'summary' },
        { type: 'string', name: 'status' },
        { type: 'string', name: 'legacyId', hidden: true },
        {
          type: 'object',
          name: 'seo',
          fields: [
            { type: 'string', name: 'title' },
            {
              type: 'object',
              name: 'og',
              fields: [{ type: 'string', name: 'image' }],
            },
          ],
        } as never,
        {
          type: 'array',
          name: 'tags',
          of: { type: 'string', name: 'tag' },
        } as never,
        {
          type: 'array',
          name: 'authors',
          fields: [{ type: 'string', name: 'name' }],
        } as never,
        {
          type: 'array',
          name: 'blocks',
          templates: [
            {
              name: 'hero',
              label: 'Hero',
              fields: [{ type: 'string', name: 'headline' }],
            },
          ],
        },
        {
          type: 'select',
          name: 'kind',
          options: [{ value: 'a', label: 'A' }],
        } as never,
      ],
    },
    {
      name: 'secret',
      path: 'content/secret',
      format: 'json',
      hidden: true,
      allowedActions: { canCreate: false },
      fields: [{ type: 'string', name: 'note' }],
    },
  ],
};

const handlerWith = (
  plugins: PluginManifest[] = [authPlugin(), contentPlugin()],
  extra: { schema?: TinaSchema; publicUrl?: string } = {}
) =>
  createRpcHandler({
    plugins: [
      ...plugins,
      coreValidatorsPlugin,
      hooksPlugin,
      mcpPlugin({ publicUrl: extra.publicUrl }),
    ],
    schema: extra.schema ?? schema,
  });

const tools = (token = 'editor-token', handler = handlerWith()) =>
  mcpClient(handler, MCP_URL, token);

afterEach(() => {
  files = seed();
  writes.mockClear();
  getSession.mockClear();
  seenAuthorization = [];
  vi.restoreAllMocks();
});

describe('the MCP route: setup refusals', () => {
  it('answers 503 mcp-needs-auth with no auth plugin, before any other check', async () => {
    const handler = handlerWith([contentPlugin()]);
    for (const request of [
      mcpRequest(
        MCP_URL,
        { method: 'tools/list' },
        { headers: { origin: 'https://evil.example' } }
      ),
      new Request(METADATA_URL),
      new Request('http://site.example/api/tina/mcp', { method: 'POST' }),
    ]) {
      const response = await handler(request);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: {
          code: 'mcp-needs-auth',
          message:
            'The MCP endpoint needs an auth plugin. Add an auth plugin to the plugins in tina/config.ts.',
        },
      });
    }
  });

  it('answers 503 mcp-needs-auth when the auth plugin has no server getSession', async () => {
    const handler = handlerWith([
      definePlugin({
        name: 'client-auth',
        provides: ['auth'],
        auth: { authorizationServer: AUTHORIZATION_SERVER },
        server: async () => ({ default: {} }),
      }),
      contentPlugin(),
    ]);
    const response = await handler(
      mcpRequest(MCP_URL, { method: 'tools/list' })
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      error: { code: 'mcp-needs-auth' },
    });
  });

  it('answers 503 mcp-auth-unsupported for a provider with no authorization server, without getSession', async () => {
    const handler = handlerWith([authPlugin(''), contentPlugin()]);
    for (const request of [
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'editor-token' }),
      new Request(METADATA_URL),
    ]) {
      const response = await handler(request);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({
        error: {
          code: 'mcp-auth-unsupported',
          message: "This auth provider doesn't support MCP sign-in yet.",
        },
      });
    }
    expect(getSession).not.toHaveBeenCalled();
  });

  it('answers 500 mcp-needs-https for http on a non-loopback host, and allows localhost and https', async () => {
    const handler = handlerWith();
    const insecure = await handler(
      mcpRequest(
        'http://site.example/api/tina/mcp',
        { method: 'tools/list' },
        { token: 'editor-token' }
      )
    );
    expect(insecure.status).toBe(500);
    const { error } = (await insecure.json()) as {
      error: { code: string; message: string };
    };
    expect(error.code).toBe('mcp-needs-https');
    expect(error.message).toContain('http://site.example/api/tina/mcp');
    expect(error.message).toContain('https scheme');
    const metadata = await handler(
      new Request(
        'http://site.example/api/tina/mcp/.well-known/oauth-protected-resource'
      )
    );
    expect(metadata.status).toBe(500);

    const local = await handler(
      mcpRequest(
        'http://localhost:3000/api/tina/mcp',
        { method: 'tools/list' },
        { token: 'editor-token' }
      )
    );
    expect(local.status).toBe(200);
    const secure = await handler(
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'editor-token' })
    );
    expect(secure.status).toBe(200);
  });

  it('fails compose with capability-no-provider when no plugin provides content', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = createRpcHandler({
      plugins: [authPlugin(), mcpPlugin()],
      schema,
    });
    const response = await handler(
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'editor-token' })
    );
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: 'runtime-compose-failed' },
    });
    expect(String(log.mock.calls[0]?.[1])).toMatch(
      /tina-mcp.*content|content.*tina-mcp/
    );
  });
});

describe('the MCP route: publicUrl', () => {
  const PROXIED = 'http://localhost:3000/api/tina/mcp';
  const handler = handlerWith(undefined, {
    publicUrl: 'https://site.example/',
  });

  it('names the public MCP URL in the metadata and the 401', async () => {
    const metadata = await handler(
      new Request(`${PROXIED}/.well-known/oauth-protected-resource`)
    );
    expect((await metadata.json()).resource).toBe(MCP_URL);
    const unauthenticated = await handler(
      mcpRequest(PROXIED, { method: 'tools/list' })
    );
    expect(unauthenticated.status).toBe(401);
    expect(unauthenticated.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${METADATA_URL}"`
    );
  });

  it('serves a non-loopback http URL, and holds the Origin to the public origin', async () => {
    const proxied = 'http://internal.example:8080/api/tina/mcp';
    const served = await handler(
      mcpRequest(
        proxied,
        { method: 'tools/list' },
        { token: 'editor-token', headers: { origin: 'https://site.example' } }
      )
    );
    expect(served.status).toBe(200);
    const internal = mcpRequest(
      proxied,
      { method: 'tools/list' },
      { token: 'editor-token' }
    );
    const headers = new Map([
      ...internal.headers,
      ['origin', 'http://internal.example:8080'],
    ]);
    Object.defineProperty(internal, 'headers', {
      value: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    });
    expect((await handler(internal)).status).toBe(403);
  });

  it('takes an origin only', () => {
    for (const publicUrl of [
      'https://site.example/api',
      'site.example',
      'https://site.example/?x=1',
    ]) {
      expect(() => mcpPlugin({ publicUrl })).toThrow(/mcp-public-url-invalid/);
    }
  });
});

describe('the MCP route: sign-in', () => {
  it('serves Protected Resource Metadata with any token, never 401', async () => {
    const handler = handlerWith();
    for (const token of [undefined, 'bad-token', 'editor-token']) {
      const response = await handler(
        new Request(
          'https://site.example:443/api/tina/mcp/.well-known/oauth-protected-resource?x=1',
          { headers: token ? { authorization: `Bearer ${token}` } : {} }
        )
      );
      expect(response.status).toBe(200);
      const metadata = OAuthProtectedResourceMetadataSchema.parse(
        await response.json()
      );
      expect(metadata).toEqual({
        resource: MCP_URL,
        authorization_servers: [AUTHORIZATION_SERVER],
        bearer_methods_supported: ['header'],
      });
    }
    expect(getSession).not.toHaveBeenCalled();
  });

  it('answers 401 with resource_metadata and no tool list when no token is sent', async () => {
    const response = await handlerWith()(
      mcpRequest(MCP_URL, { method: 'tools/list' })
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${METADATA_URL}"`
    );
    const body = await response.text();
    expect(body).not.toContain('list_documents');
  });

  it.each([
    ['a query-string token', `${MCP_URL}?access_token=editor-token`, {}],
    ['a Basic credential', MCP_URL, { authorization: 'Basic ZWRpdG9yOng=' }],
  ])('counts %s as no token', async (_name, url, headers) => {
    const response = await handlerWith()(
      mcpRequest(url, { method: 'tools/list' }, { headers })
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).not.toContain(
      'invalid_token'
    );
  });

  it('accepts a lowercase bearer scheme', async () => {
    const response = await handlerWith()(
      mcpRequest(
        MCP_URL,
        { method: 'tools/list' },
        { headers: { authorization: 'bearer editor-token' } }
      )
    );
    expect(response.status).toBe(200);
  });

  it('answers 401 invalid_token for a token getSession refuses, and again after revocation', async () => {
    const handler = handlerWith();
    const refused = await handler(
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'bad-token' })
    );
    expect(refused.status).toBe(401);
    expect(refused.headers.get('www-authenticate')).toBe(
      `Bearer resource_metadata="${METADATA_URL}", error="invalid_token"`
    );
    expect(await refused.text()).not.toContain('list_documents');

    const client = tools('editor-token', handler);
    expect(
      (await client.callTool('list_documents', { collection: 'post' })).isError
    ).toBe(false);
    getSession.mockResolvedValueOnce(null);
    const revoked = await handler(
      mcpRequest(
        MCP_URL,
        {
          method: 'tools/call',
          params: { name: 'list_documents', arguments: { collection: 'post' } },
        },
        { token: 'editor-token' }
      )
    );
    expect(revoked.status).toBe(401);
    expect(revoked.headers.get('www-authenticate')).toContain(
      'error="invalid_token"'
    );
    expect(await revoked.text()).not.toContain('Alpha');
  });

  it('answers a generic 500 when getSession throws, with no token in the body or the log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    getSession.mockRejectedValueOnce(new Error('identity outage'));
    const response = await handlerWith()(
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'editor-token' })
    );
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({
      error: { code: 'op-failed', message: 'Operation failed.' },
    });
    expect(body).not.toContain('editor-token');
    expect(
      JSON.stringify(log.mock.calls.map((call) => call.map(String)))
    ).not.toContain('editor-token');
  });

  it('refuses a foreign Origin with 403 and allows no Origin', async () => {
    const handler = handlerWith();
    const foreign = mcpRequest(
      MCP_URL,
      { method: 'tools/list' },
      { token: 'editor-token' }
    );
    // happy-dom drops the forbidden Origin header, so the test states it.
    const headers = new Map([
      ...foreign.headers,
      ['origin', 'https://evil.example'],
    ]);
    Object.defineProperty(foreign, 'headers', {
      value: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    });
    const refused = await handler(foreign);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      error: { code: 'cross-origin-forbidden' },
    });
    expect(getSession).not.toHaveBeenCalled();
    const noOrigin = await handler(
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'editor-token' })
    );
    expect(noOrigin.status).toBe(200);
  });
});

describe('the MCP route: methods, paths and body size', () => {
  it('answers GET, DELETE and OPTIONS with 405, other paths with 404, and runs no tool', async () => {
    const handler = handlerWith();
    for (const method of ['GET', 'DELETE', 'OPTIONS']) {
      const response = await handler(
        new Request(MCP_URL, {
          method,
          headers: { authorization: 'Bearer editor-token' },
        })
      );
      expect(response.status).toBe(405);
      expect(
        [...response.headers.keys()].filter((name) =>
          name.startsWith('access-control-')
        )
      ).toEqual([]);
    }
    const other = await handler(
      new Request(`${MCP_URL}/other`, {
        headers: { authorization: 'Bearer editor-token' },
      })
    );
    expect(other.status).toBe(404);
    expect(getSession).not.toHaveBeenCalled();
  });

  it('answers 413 body-too-large for a body over the limit and accepts one at the limit', async () => {
    const handler = handlerWith();
    const message = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
    });
    const padded = (size: number) =>
      message + ' '.repeat(size - message.length);
    const send = (body: string) =>
      handler(
        new Request(MCP_URL, {
          method: 'POST',
          headers: {
            authorization: 'Bearer editor-token',
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body,
        })
      );
    const tooLarge = await send(padded(MAX_REQUEST_BODY_BYTES + 1));
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({
      error: { code: 'body-too-large' },
    });
    expect(getSession).not.toHaveBeenCalled();
    const atLimit = await send(padded(MAX_REQUEST_BODY_BYTES));
    expect(atLimit.status).toBe(200);
  });
});

describe('the MCP tools on createRpcHandler', () => {
  it('lists exactly five tools', async () => {
    expect((await tools().listTools()).sort()).toEqual([
      'create_document',
      'get_document',
      'list_collections',
      'list_documents',
      'update_document',
    ]);
  });

  it('lists every collection with nested field shapes, hidden ones included', async () => {
    const { isError, value } = await tools().callTool('list_collections');
    expect(isError).toBe(false);
    const { collections } = value as { collections: Record<string, unknown>[] };
    expect(
      collections.map(({ name, hidden, canCreate }) => ({
        name,
        hidden,
        canCreate,
      }))
    ).toEqual([
      { name: 'post', hidden: false, canCreate: true },
      { name: 'secret', hidden: true, canCreate: false },
    ]);
    const fields = collections[0].fields as Record<string, unknown>[];
    const byName = Object.fromEntries(
      fields.map((field) => [field.name, field])
    );
    expect(byName.title).toEqual({
      name: 'title',
      type: 'string',
      label: 'Title',
      required: true,
    });
    expect(byName.seo).toEqual({
      name: 'seo',
      type: 'object',
      required: false,
      fields: [
        { name: 'title', type: 'string', required: false },
        {
          name: 'og',
          type: 'object',
          required: false,
          fields: [{ name: 'image', type: 'string', required: false }],
        },
      ],
    });
    expect(byName.tags).toMatchObject({
      list: { name: 'tag', type: 'string' },
    });
    expect(byName.authors).toMatchObject({
      fields: [{ name: 'name', type: 'string' }],
    });
    expect(byName.blocks).toMatchObject({
      templates: [
        {
          name: 'hero',
          label: 'Hero',
          fields: [{ name: 'headline', type: 'string' }],
        },
      ],
    });
    expect(byName.kind).toMatchObject({
      options: [{ value: 'a', label: 'A' }],
    });
  });

  it('pages list_documents through the cursor and checks the limit', async () => {
    const client = tools();
    const first = await client.callTool('list_documents', {
      collection: 'post',
      limit: 2,
    });
    const page1 = first.value as {
      documents: { path: string }[];
      nextCursor?: string;
    };
    expect(page1.documents.map(({ path }) => path)).toEqual([
      'content/posts/a.md',
      'content/posts/b.md',
    ]);
    expect(page1.documents[0]).toEqual({
      path: 'content/posts/a.md',
      title: 'Alpha',
      updatedAt: NOW,
    });
    const rest: string[] = [];
    let cursor = page1.nextCursor;
    while (cursor) {
      const page = (
        await client.callTool('list_documents', {
          collection: 'post',
          limit: 2,
          cursor,
        })
      ).value as { documents: { path: string }[]; nextCursor?: string };
      rest.push(...page.documents.map(({ path }) => path));
      cursor = page.nextCursor;
    }
    expect(rest).toEqual([
      'content/posts/c.md',
      'content/posts/d.md',
      'content/posts/e.md',
    ]);

    for (const limit of [0, 51]) {
      expect(
        await client.callTool('list_documents', { collection: 'post', limit })
      ).toEqual({
        isError: true,
        value: {
          code: 'invalid-input',
          message: 'limit must be a whole number from 1 to 50.',
        },
      });
    }
    expect(
      await client.callTool('list_documents', {
        collection: 'post',
        cursor: 'forged',
      })
    ).toEqual({
      isError: true,
      value: { code: 'validation', message: 'The page cursor is not valid.' },
    });
  });

  it('reads one document with get_document', async () => {
    expect(
      await tools().callTool('get_document', {
        collection: 'post',
        path: 'content/posts/b.md',
      })
    ).toEqual({
      isError: false,
      value: { path: 'content/posts/b.md', value: { title: 'Bravo' } },
    });
  });

  it('answers not-found for a missing path or an unknown collection, and calls no op for the collection', async () => {
    const client = tools();
    expect(
      await client.callTool('get_document', {
        collection: 'post',
        path: 'content/posts/zz.md',
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'not-found',
        message: 'No document at "content/posts/zz.md".',
      },
    });
    seenAuthorization = [];
    for (const name of ['list_documents', 'get_document', 'update_document']) {
      expect(
        await client.callTool(name, {
          collection: 'nope',
          path: 'x',
          values: { title: 'X' },
        })
      ).toEqual({
        isError: true,
        value: { code: 'not-found', message: 'No collection named "nope".' },
      });
    }
    expect(seenAuthorization).toEqual([]);
  });

  it('updates one field and keeps every other field, hidden ones included', async () => {
    const { isError, value } = await tools().callTool('update_document', {
      collection: 'post',
      path: 'content/posts/a.md',
      values: { summary: 'New' },
    });
    expect(isError).toBe(false);
    expect(value).toEqual({
      path: 'content/posts/a.md',
      hookWarnings: ['The afterSave hook "noPublish" failed.'],
    });
    expect(files.get('content/posts/a.md')).toEqual({
      title: 'Alpha',
      legacyId: 'L1',
      seo: { title: 'S' },
      tags: ['x'],
      summary: 'New',
    });
  });

  it('runs the op with the route request bearer token and session in requestContext()', async () => {
    await tools().callTool('get_document', {
      collection: 'post',
      path: 'content/posts/a.md',
    });
    expect(seenAuthorization).toEqual(['Bearer editor-token']);
  });

  it.each([
    [{}, 'Send at least one field to change.'],
    [{ _sys: {} }, '"_sys" cannot be changed.'],
    [{ _template: 'hero' }, '"_template" cannot be changed.'],
    [{ nope: 1 }, 'The collection "post" has no field "nope".'],
  ])(
    'refuses values %j with invalid-input and writes nothing',
    async (values, message) => {
      expect(
        await tools().callTool('update_document', {
          collection: 'post',
          path: 'content/posts/a.md',
          values,
        })
      ).toEqual({ isError: true, value: { code: 'invalid-input', message } });
      expect(writes).not.toHaveBeenCalled();
    }
  );

  it('saves null for an optional field and refuses null for a required one', async () => {
    const client = tools();
    expect(
      (
        await client.callTool('update_document', {
          collection: 'post',
          path: 'content/posts/a.md',
          values: { summary: null },
        })
      ).isError
    ).toBe(false);
    expect(files.get('content/posts/a.md')?.summary).toBeNull();
    const required = await client.callTool('update_document', {
      collection: 'post',
      path: 'content/posts/b.md',
      values: { title: null },
    });
    expect(required).toMatchObject({
      isError: true,
      value: {
        code: 'validation',
        fieldErrors: { title: [expect.any(String)] },
      },
    });
    expect(files.get('content/posts/b.md')).toEqual({ title: 'Bravo' });
  });

  it('answers hook-rejected with the reject() message and writes nothing', async () => {
    expect(
      await tools().callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { status: 'published' },
      })
    ).toEqual({
      isError: true,
      value: { code: 'hook-rejected', message: 'Only admins can publish' },
    });
    expect(writes).not.toHaveBeenCalled();
  });

  it('saves past a client-only beforeSave hook, which does not run', async () => {
    const { isError } = await tools().callTool('update_document', {
      collection: 'post',
      path: 'content/posts/a.md',
      values: { summary: 'From the assistant' },
    });
    expect(isError).toBe(false);
    expect(files.get('content/posts/a.md')?.summary).toBe('From the assistant');
  });

  it('answers not-found for an update to a missing path and sends no update', async () => {
    expect(
      await tools().callTool('update_document', {
        collection: 'post',
        path: 'content/posts/new.md',
        values: { title: 'New' },
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'not-found',
        message: 'No document at "content/posts/new.md".',
      },
    });
    expect(writes).not.toHaveBeenCalled();
  });

  it('lets a session without content:save read, and refuses its writes', async () => {
    const client = tools('viewer-token');
    expect((await client.callTool('list_collections')).isError).toBe(false);
    expect(
      (await client.callTool('list_documents', { collection: 'post' })).isError
    ).toBe(false);
    expect(
      (
        await client.callTool('get_document', {
          collection: 'post',
          path: 'content/posts/a.md',
        })
      ).isError
    ).toBe(false);
    expect(
      await client.callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { summary: 'x' },
      })
    ).toMatchObject({ isError: true, value: { code: 'forbidden' } });
    expect(writes).not.toHaveBeenCalled();
  });

  it('lets an editor without write permission read, and refuses create and update with nothing written', async () => {
    const creating = definePlugin({
      name: 'test-creating-content',
      provides: ['content'],
      server: async () => ({
        default: defineServerPlugin({
          ...contentServer,
          create: async ({ path, value }: ContentSaveInput) => {
            writes(path, value);
            files.set(path, value);
            return { path, document: value };
          },
        }),
      }),
    });
    const client = tools('viewer-token', handlerWith([authPlugin(), creating]));
    for (const [name, args] of [
      ['list_collections', {}],
      ['list_documents', { collection: 'post' }],
      ['get_document', { collection: 'post', path: 'content/posts/a.md' }],
    ] as const) {
      expect((await client.callTool(name, args)).isError).toBe(false);
    }
    expect(
      await client.callTool('create_document', {
        collection: 'post',
        path: 'content/posts/new.md',
        value: { title: 'N' },
      })
    ).toMatchObject({ isError: true, value: { code: 'forbidden' } });
    expect(
      await client.callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { summary: 'x' },
      })
    ).toMatchObject({ isError: true, value: { code: 'forbidden' } });
    expect(writes).not.toHaveBeenCalled();
    expect(files.has('content/posts/new.md')).toBe(false);
  });

  it('holds the content provider requires permission for every op', async () => {
    const handler = handlerWith([authPlugin(), contentPlugin('content:read')]);
    const viewer = tools('viewer-token', handler);
    for (const [name, args] of [
      ['list_documents', { collection: 'post' }],
      ['get_document', { collection: 'post', path: 'content/posts/a.md' }],
      [
        'update_document',
        {
          collection: 'post',
          path: 'content/posts/a.md',
          values: { summary: 'x' },
        },
      ],
    ] as const) {
      expect(await viewer.callTool(name, args)).toMatchObject({
        isError: true,
        value: { code: 'forbidden' },
      });
    }
    expect(writes).not.toHaveBeenCalled();
    const reader = tools('reader-token', handler);
    expect(
      (
        await reader.callTool('get_document', {
          collection: 'post',
          path: 'content/posts/a.md',
        })
      ).isError
    ).toBe(false);
  });

  it('answers unsupported for create_document where the provider mounts no create', async () => {
    expect(
      await tools().callTool('create_document', {
        collection: 'post',
        path: 'content/posts/new.md',
        value: { title: 'N' },
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'unsupported',
        message:
          'This content provider does not support `content/create` over MCP.',
      },
    });
    expect(writes).not.toHaveBeenCalled();
  });

  it('answers unsupported for get_document where the provider mounts no get', async () => {
    const handler = handlerWith([
      authPlugin(),
      definePlugin({ name: 'content-without-server', provides: ['content'] }),
    ]);
    expect(
      await tools('editor-token', handler).callTool('get_document', {
        collection: 'post',
        path: 'content/posts/a.md',
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'unsupported',
        message:
          'This content provider does not support `content/get` over MCP.',
      },
    });
  });

  it('keeps the message of an op that throws private', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    files.set('content/posts/boom.md', { title: 'Boom' });
    vi.spyOn(contentServer, 'get').mockRejectedValueOnce(
      new Error('secret internals')
    );
    const handler = handlerWith();
    const outcome = await tools('editor-token', handler).callTool(
      'get_document',
      {
        collection: 'post',
        path: 'content/posts/boom.md',
      }
    );
    expect(outcome).toEqual({
      isError: true,
      value: { code: 'op-failed', message: 'Operation failed.' },
    });
    expect(JSON.stringify(outcome)).not.toContain('secret');
    expect(log).toHaveBeenCalled();
  });

  it('passes a provider refusal through with its code', async () => {
    vi.spyOn(contentServer, 'get').mockRejectedValueOnce(
      new ProviderRefusalError('branch-not-found', 'No branch "nope".')
    );
    expect(
      await tools().callTool('get_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        branch: 'nope',
      })
    ).toEqual({
      isError: true,
      value: { code: 'branch-not-found', message: 'No branch "nope".' },
    });
  });
});

describe('the content op shapes', () => {
  it('holds the tinaCloud() server segment to the ops the MCP tools call', () => {
    type Ops = McpContentOps['content'];
    expectTypeOf<TinaCloudContentServer['get']>().toEqualTypeOf<
      (input: Parameters<Ops['get']>[0]) => Promise<DocumentEntry | null>
    >();
    expectTypeOf<TinaCloudContentServer['list']>().toEqualTypeOf<
      (input: Parameters<Ops['list']>[0]) => Promise<DocumentConnection>
    >();
    expectTypeOf<Parameters<Ops['update']>[0]>().toEqualTypeOf<
      Parameters<TinaCloudContentServer['update']>[0]
    >();
    expectTypeOf<Parameters<Ops['create']>[0]>().toEqualTypeOf<
      Parameters<TinaCloudContentServer['create']>[0]
    >();
  });
});

describe('the MCP tools: round 2 checks', () => {
  it('names the op that is missing when update_document finds no content/get', async () => {
    const handler = handlerWith([
      authPlugin(),
      definePlugin({
        name: 'update-only',
        provides: ['content'],
        server: async () => ({
          default: defineServerPlugin({ update: contentServer.update }),
        }),
      }),
    ]);
    expect(
      await tools('editor-token', handler).callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { summary: 'x' },
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'unsupported',
        message:
          'This content provider does not support `content/get` over MCP.',
      },
    });
  });

  it('answers unauthorized when the session ends during the call', async () => {
    const editor = sessions['editor-token'];
    getSession.mockResolvedValueOnce(editor).mockResolvedValueOnce(null);
    expect(
      await tools().callTool('get_document', {
        collection: 'post',
        path: 'content/posts/a.md',
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'unauthorized',
        message: 'Your session has ended. Sign in again.',
      },
    });
  });

  it('marks the metadata and the 401 as not cacheable', async () => {
    const handler = handlerWith();
    expect(
      (await handler(new Request(METADATA_URL))).headers.get('cache-control')
    ).toBe('no-store');
    expect(
      (
        await handler(mcpRequest(MCP_URL, { method: 'tools/list' }))
      ).headers.get('cache-control')
    ).toBe('no-store');
  });

  it('describes the create path form and one call per document', async () => {
    const response = await handlerWith()(
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'editor-token' })
    );
    const { result } = (await response.json()) as {
      result: { tools: { name: string; description: string }[] };
    };
    const describe = Object.fromEntries(
      result.tools.map(({ name, description }) => [name, description])
    );
    expect(describe.create_document).toContain(
      '`<collection.path>/<name>.<ext>`'
    );
    expect(describe.create_document).not.toContain('_template');
    expect(describe.update_document).toContain(
      'Send all changes to one document in one call, not in parallel calls.'
    );
  });
});

describe('a versioned content provider behind the RPC handler', () => {
  const PATH = 'content/posts/a.md';
  let revision: number;
  let stored: TinaDocument | null;

  const entry = () =>
    stored ? { path: PATH, document: stored, version: `v${revision}` } : null;

  const versioned = definePlugin({
    name: 'test-versioned-content',
    provides: ['content'],
    server: async () => ({
      default: defineServerPlugin({
        get: async () => entry(),
        update: async ({ value, baseRef }: ContentSaveInput) => {
          if (baseRef !== undefined) {
            if (!stored) throw new ProviderRefusalError('not-found', 'gone');
            if (baseRef !== `v${revision}`) {
              throw new ProviderRefusalError('conflict', 'stale');
            }
          }
          revision += 1;
          stored = value;
          return entry();
        },
      }),
    }),
  });

  const start = () => {
    revision = 1;
    stored = { title: 'Alpha' };
    const handler = handlerWith([authPlugin(), versioned]);
    const rpc = async (baseRef: unknown) => {
      const response = await handler(
        new Request(MCP_URL.replace('/mcp', '/content/update'), {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer editor-token',
          },
          body: JSON.stringify({
            collection: 'post',
            path: PATH,
            value: { title: 'Mine' },
            baseRef,
          }),
        })
      );
      return { status: response.status, body: await response.json() };
    };
    return { client: tools('editor-token', handler), rpc };
  };

  it('checks the baseRef of an RPC content/update, through the server hooks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { rpc } = start();
    for (const invalid of ['', null, 1]) {
      expect(JSON.stringify((await rpc(invalid)).body)).toContain(
        'invalid-input'
      );
    }
    expect((await rpc('old')).status).toBe(409);
    expect(stored).toEqual({ title: 'Alpha' });
    expect((await rpc('v1')).body).toMatchObject({
      entry: { version: 'v2' },
    });
    stored = null;
    expect(JSON.stringify((await rpc('v2')).body)).toContain('not-found');
    expect(stored).toBeNull();
  });

  it('refuses an update_document with an old or invalid baseRef and writes nothing', async () => {
    const { client } = start();
    const update = (baseRef: unknown) =>
      client.callTool('update_document', {
        collection: 'post',
        path: PATH,
        values: { title: 'Mine' },
        baseRef,
      });
    expect(await update('old')).toMatchObject({
      isError: true,
      value: { code: 'conflict' },
    });
    for (const invalid of ['', null, 1]) {
      expect(await update(invalid)).toMatchObject({ isError: true });
    }
    expect(stored).toEqual({ title: 'Alpha' });
  });
});

describe('the MCP tools: templated collections', () => {
  const templatedSchema: TinaSchema = {
    collections: [
      {
        name: 'doc',
        label: 'Docs',
        path: 'content/docs',
        format: 'mdx',
        templates: [
          {
            name: 'guide',
            label: 'Guide',
            fields: [
              {
                type: 'string',
                name: 'title',
                label: 'Title',
                validators: [{ name: 'required' }],
              },
              { type: 'string', name: 'summary' },
            ],
          },
          {
            name: 'reference',
            label: 'Reference',
            fields: [
              { type: 'string', name: 'title' },
              { type: 'string', name: 'signature' },
            ],
          },
        ],
      },
    ],
  };

  const client = () =>
    tools('editor-token', handlerWith(undefined, { schema: templatedSchema }));

  it('answers conflict, not invalid-input, when the template changed since the version', async () => {
    const update = vi.fn();
    const changed = definePlugin({
      name: 'test-changed-template',
      provides: ['content'],
      server: async () => ({
        default: defineServerPlugin({
          get: async () => ({
            path: 'content/docs/start.mdx',
            document: { _template: 'reference', title: 'Start' },
            version: 'v2',
          }),
          update,
        }),
      }),
    });
    const answer = await tools(
      'editor-token',
      handlerWith([authPlugin(), changed], { schema: templatedSchema })
    ).callTool('update_document', {
      collection: 'doc',
      path: 'content/docs/start.mdx',
      values: { summary: 'Mine' },
      baseRef: 'v1',
    });
    expect(answer).toMatchObject({
      isError: true,
      value: { code: 'conflict' },
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('lists templates instead of fields for a templated collection', async () => {
    const { isError, value } = await client().callTool('list_collections');
    expect(isError).toBe(false);
    expect(value).toEqual({
      collections: [
        {
          name: 'doc',
          label: 'Docs',
          format: 'mdx',
          path: 'content/docs',
          hidden: false,
          canCreate: true,
          templates: [
            {
              name: 'guide',
              label: 'Guide',
              fields: [
                {
                  name: 'title',
                  type: 'string',
                  label: 'Title',
                  required: true,
                },
                { name: 'summary', type: 'string', required: false },
              ],
            },
            {
              name: 'reference',
              label: 'Reference',
              fields: [
                { name: 'title', type: 'string', required: false },
                { name: 'signature', type: 'string', required: false },
              ],
            },
          ],
        },
      ],
    });
  });

  it('updates a templated document, keeping _template and dropping non-field keys', async () => {
    files.set('content/docs/start.mdx', {
      _template: 'guide',
      title: 'Start',
      summary: 'Old',
      __typename: 'DocGuide',
    });
    const { isError } = await client().callTool('update_document', {
      collection: 'doc',
      path: 'content/docs/start.mdx',
      values: { summary: 'Updated' },
    });
    expect(isError).toBe(false);
    expect(files.get('content/docs/start.mdx')).toEqual({
      _template: 'guide',
      title: 'Start',
      summary: 'Updated',
    });
  });

  it('refuses a field from another template or a document with an unknown _template', async () => {
    files.set('content/docs/start.mdx', { _template: 'guide', title: 'Start' });
    files.set('content/docs/broken.mdx', {
      _template: 'gone',
      title: 'Broken',
    });

    expect(
      await client().callTool('update_document', {
        collection: 'doc',
        path: 'content/docs/start.mdx',
        values: { signature: 'fn()' },
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'invalid-input',
        message:
          'The template "guide" of collection "doc" has no field "signature".',
      },
    });
    expect(
      await client().callTool('update_document', {
        collection: 'doc',
        path: 'content/docs/broken.mdx',
        values: { title: 'Fixed' },
      })
    ).toEqual({
      isError: true,
      value: {
        code: 'invalid-template',
        message: 'Choose a template of this collection.',
      },
    });
    expect(writes).not.toHaveBeenCalled();
  });
});
