import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  defineHook,
  defineHooksPlugin,
  defineServerHook,
} from '../../../core/form/hooks';
import { definePlugin } from '../../../core/plugin';
import { createRpcHandler } from '../../../rpc/handler';
import { defineServerPlugin, toUserId } from '../../../server';
import {
  tinaCloudIdentity,
  tinaCloudUser,
} from '../../../test/tinacloud-login';
import { TINACLOUD_IDENTITY_URL } from '../client';
import { tinaCloud } from '../tinacloud.plugin';
import { contentUrl } from './request';

const shout = defineHook('shout', {
  server: async () => ({
    default: defineServerHook(() => ({
      beforeSave: (document, { session }) => ({
        ...document,
        title: String(document.title).toUpperCase(),
        savedBy: session?.identity.id ?? null,
      }),
    })),
  }),
});

const handler = createRpcHandler({
  plugins: [
    tinaCloud({ clientId: 'abc' }),
    defineHooksPlugin('test:hooks', [shout]),
  ],
  schema: {
    collections: [
      { name: 'post', format: 'mdx', fields: [], hooks: [shout()] },
    ],
  },
});

const stubTinaCloud = (answerWrite?: () => Response) => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`) {
      return Response.json({ role: 'editor', defaultBranch: 'main' });
    }
    if (url.startsWith(TINACLOUD_IDENTITY_URL)) return tinaCloudIdentity(url);
    if (answerWrite) return answerWrite();
    const { variables } = JSON.parse(String(init?.body));
    return Response.json({
      data: {
        updateDocument: {
          _sys: { path: variables.path, revision: 'r1' },
          _values: variables.params,
        },
      },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const saveRequest = (value: Record<string, unknown>, branch?: string) =>
  new Request('http://tina.local/api/tina/content/update', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer id-token',
    },
    body: JSON.stringify({
      collection: 'post',
      path: 'content/posts/a.mdx',
      value,
      branch,
    }),
  });

afterEach(() => vi.unstubAllGlobals());

describe('tinaCloud() content/update on the site server', () => {
  it('verifies the session, runs the server hook, then writes the result with the editor token', async () => {
    const fetchMock = stubTinaCloud();
    const response = await handler(saveRequest({ title: 'hi' }));

    expect(response.status).toBe(200);
    const write = fetchMock.mock.calls.find(
      ([url]) => url === contentUrl('abc', 'main')
    );
    expect(JSON.parse(String(write?.[1]?.body)).variables.params).toEqual({
      title: 'HI',
      savedBy: tinaCloudUser.id,
    });
    expect(new Headers(write?.[1]?.headers).get('Authorization')).toBe(
      'Bearer id-token'
    );
    expect(await response.json()).toEqual({
      entry: {
        path: 'content/posts/a.mdx',
        document: { title: 'HI', savedBy: tinaCloudUser.id },
        revision: 'r1',
      },
      hookWarnings: [],
    });
  });

  it('writes the full stored document to the branch the save names', async () => {
    const fetchMock = stubTinaCloud();
    const value = {
      title: 'hi',
      body: 'Intro **bold**\n\n<Callout tone="info" />\n',
      blocks: [{ _template: 'Callout', text: 'One *two*\n' }],
      notes: ['First **note**\n', null, 'Last\n'],
      tags: ['a', null, 'b'],
    };
    const response = await handler(saveRequest(value, 'feat/x'));

    expect(response.status).toBe(200);
    const writes = fetchMock.mock.calls.filter(
      ([url]) => !url.startsWith(TINACLOUD_IDENTITY_URL)
    );
    expect(writes.map(([url]) => url)).toEqual([contentUrl('abc', 'feat/x')]);
    const [[, init]] = writes;
    expect(JSON.parse(String(init?.body)).variables).toEqual({
      collection: 'post',
      path: 'content/posts/a.mdx',
      params: { ...value, title: 'HI', savedBy: tinaCloudUser.id },
    });
    expect(new Headers(init?.headers).get('x-tina-content-contract')).toBe('4');
  });

  it('answers a TinaCloud validation failure with its field errors', async () => {
    stubTinaCloud(() =>
      Response.json({
        errors: [
          {
            message: 'Title is taken.',
            extensions: { code: 'VALIDATION', field: 'title' },
          },
          {
            message: 'Text is required.',
            extensions: { code: 'VALIDATION', field: 'blocks.1.text' },
          },
        ],
      })
    );
    const response = await handler(saveRequest({ title: 'hi' }));
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: {
        code: 'validation',
        message: 'Some fields are not valid. Fix them and try again.',
        fieldErrors: {
          title: ['Title is taken.'],
          'blocks.1.text': ['Text is required.'],
        },
      },
    });
  });

  it('passes a conflict of the TinaCloud write through as 409 with the fixed message', async () => {
    stubTinaCloud(() =>
      Response.json({
        errors: [
          {
            message: 'tinacloud says: row 7 changed',
            extensions: { code: 'CONFLICT' },
          },
        ],
      })
    );
    const response = await handler(saveRequest({ title: 'hi' }));
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      error: {
        code: 'conflict',
        message: 'Someone else saved this document first.',
      },
    });
  });

  it('hands the hook the default branch when the save names none', async () => {
    stubTinaCloud();
    const seen = vi.fn();
    const probe = defineHook('branchProbe', {
      server: async () => ({
        default: defineServerHook(() => ({
          beforeSave: (document, { branch }) => {
            seen(branch);
            return document;
          },
        })),
      }),
    });
    const probing = createRpcHandler({
      plugins: [
        tinaCloud({ clientId: 'abc' }),
        defineHooksPlugin('test:branch', [probe]),
      ],
      schema: {
        collections: [
          { name: 'post', format: 'mdx', fields: [], hooks: [probe()] },
        ],
      },
    });
    const response = await probing(saveRequest({ title: 'hi' }));
    expect(response.status).toBe(200);
    expect(seen).toHaveBeenCalledWith('main');
  });

  const graphQLError = (code: string) => () =>
    Response.json({ errors: [{ message: 'refused', extensions: { code } }] });

  it.each([
    [
      'a forbidden write',
      graphQLError('FORBIDDEN'),
      403,
      'forbidden',
      "You don't have permission to do that.",
    ],
    [
      'an expired token',
      () => new Response('', { status: 401 }),
      401,
      'unauthorized',
      'Your session has ended. Sign in again.',
    ],
    [
      'a missing branch',
      graphQLError('BRANCH_NOT_FOUND'),
      422,
      'branch-not-found',
      "This branch doesn't exist. Choose another branch.",
    ],
  ])(
    'answers %s with its content error code',
    async (_, answerWrite, status, code, message) => {
      stubTinaCloud(answerWrite);
      const response = await handler(saveRequest({ title: 'hi' }));
      expect(response.status).toBe(status);
      expect(await response.json()).toEqual({ error: { code, message } });
    }
  );

  it('answers an unknown TinaCloud failure with the generic 500', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    stubTinaCloud(() => new Response('upstream detail', { status: 500 }));
    const response = await handler(saveRequest({ title: 'hi' }));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('upstream detail');
    consoleError.mockRestore();
  });

  it('needs tinaCloud() as the auth provider for its content write', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    const fetchMock = stubTinaCloud();
    const otherAuth = createRpcHandler({
      plugins: [
        tinaCloud({ clientId: 'abc' }),
        definePlugin({
          name: 'test:auth',
          provides: ['auth'],
          overrides: [{ capability: 'auth' }],
          server: async () => ({
            default: defineServerPlugin({
              getSession: async () => ({
                identity: { id: toUserId('ada') },
                roles: ['admin'],
              }),
            }),
          }),
        }),
      ],
      schema: { collections: [{ name: 'post', format: 'mdx', fields: [] }] },
    });
    const response = await otherAuth(
      new Request('http://tina.local/api/tina/content/update', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer other-token',
        },
        body: JSON.stringify({
          collection: 'post',
          path: 'content/posts/a.mdx',
          value: {},
        }),
      })
    );
    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(String(consoleError.mock.calls[0]?.[1])).toMatch(
      /needs tinaCloud\(\) as the auth provider/
    );
    consoleError.mockRestore();
  });
});

describe('tinaCloud() content/create on the site server', () => {
  const createRequest = (path = 'content/posts/new.mdx') =>
    new Request('http://tina.local/api/tina/content/create', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer id-token',
      },
      body: JSON.stringify({
        collection: 'post',
        path,
        value: { title: 'hi' },
      }),
    });

  const stubCreate = (
    _role: 'editor',
    existing: boolean,
    revision: string | null = 'r1'
  ) => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`) {
        return Response.json({ role: 'editor', defaultBranch: 'main' });
      }
      if (url.startsWith(TINACLOUD_IDENTITY_URL)) {
        return tinaCloudIdentity(url, { role: 'editor' });
      }
      const { query, variables } = JSON.parse(String(init?.body));
      if (String(query).includes('createDocument')) {
        return Response.json({
          data: {
            createDocument: {
              _sys: { path: variables.path, revision },
              _values: variables.params,
            },
          },
        });
      }
      return Response.json({
        data: {
          document: existing
            ? { _sys: { path: variables.path, revision: 'r1' }, _values: {} }
            : null,
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  const createsOf = (fetchMock: ReturnType<typeof vi.fn>) =>
    fetchMock.mock.calls.filter(([, init]) =>
      String(init?.body).includes('createDocument')
    );

  it('runs the server hook, then creates the document with the editor token', async () => {
    const fetchMock = stubCreate('editor', false);
    const response = await handler(createRequest());

    expect(response.status).toBe(200);
    const [create] = createsOf(fetchMock);
    expect(JSON.parse(String(create?.[1]?.body)).variables).toEqual({
      collection: 'post',
      path: 'content/posts/new.mdx',
      params: { title: 'HI', savedBy: tinaCloudUser.id },
    });
    expect(JSON.parse(String(create?.[1]?.body)).query).toContain(
      '_sys { path revision }'
    );
    expect(await response.json()).toMatchObject({
      entry: { revision: 'r1' },
    });
    expect(new Headers(create?.[1]?.headers).get('Authorization')).toBe(
      'Bearer id-token'
    );
  });

  it.each([null, ''])(
    'rejects a create response with revision %j',
    async (revision) => {
      stubCreate('editor', false, revision);
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const response = await handler(createRequest());
        expect(response.status).toBe(500);
        expect(await response.json()).not.toHaveProperty('entry');
      } finally {
        log.mockRestore();
      }
    }
  );

  it('refuses a path that already has a document and creates nothing', async () => {
    const fetchMock = stubCreate('editor', true);
    const response = await handler(createRequest());

    expect(response.status).toBe(422);
    expect((await response.json()).error.code).toBe('name-taken');
    expect(createsOf(fetchMock)).toEqual([]);
  });

  it('refuses a create in a collection that disallows new documents', async () => {
    const fetchMock = stubCreate('editor', false);
    const seen = vi.fn();
    const probe = defineHook('createProbe', {
      server: async () => ({
        default: defineServerHook(() => ({
          beforeSave: (document) => {
            seen();
            return document;
          },
        })),
      }),
    });
    const restricted = createRpcHandler({
      plugins: [
        tinaCloud({ clientId: 'abc' }),
        defineHooksPlugin('test:create-probe', [probe]),
      ],
      schema: {
        collections: [
          {
            name: 'post',
            format: 'mdx',
            fields: [],
            hooks: [probe()],
            allowedActions: { canCreate: false },
          },
        ],
      },
    });
    const response = await restricted(createRequest());

    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('forbidden');
    expect(seen).not.toHaveBeenCalled();
    expect(createsOf(fetchMock)).toEqual([]);
  });

  it('needs a session', async () => {
    const fetchMock = stubCreate('editor', false);
    const response = await handler(
      new Request('http://tina.local/api/tina/content/create', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          collection: 'post',
          path: 'content/posts/new.mdx',
          value: { title: 'hi' },
        }),
      })
    );

    expect(response.status).toBe(401);
    expect(createsOf(fetchMock)).toEqual([]);
  });
});

describe('tinaCloud() content/get and content/list on the site server', () => {
  const readHandler = createRpcHandler({
    plugins: [tinaCloud({ clientId: 'abc' })],
    schema: { collections: [{ name: 'post', format: 'mdx', fields: [] }] },
  });

  const page = (
    nodes: { path: string; title?: string }[],
    endCursor: string | null
  ) =>
    Response.json({
      data: {
        collection: {
          documents: {
            edges: nodes.map(({ path, title }) => ({
              node: {
                _sys: {
                  path,
                  relativePath: path.replace('content/posts/', ''),
                  title: title ?? null,
                },
              },
            })),
            pageInfo: { hasNextPage: endCursor !== null, endCursor },
          },
        },
      },
    });

  const stubReads = (answerSecondPage?: () => Response) => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`) {
        return Response.json({ role: 'editor', defaultBranch: 'main' });
      }
      if (url.startsWith(TINACLOUD_IDENTITY_URL)) return tinaCloudIdentity(url);
      if (url !== contentUrl('abc', 'main')) {
        return Response.json({
          errors: [
            { message: 'unknown', extensions: { code: 'BRANCH_NOT_FOUND' } },
          ],
        });
      }
      const { query, variables } = JSON.parse(String(init?.body));
      if (String(query).includes('document(')) {
        return Response.json({
          data: {
            document:
              variables.path === 'content/posts/a.mdx'
                ? {
                    _sys: { path: variables.path, revision: 'r1' },
                    _values: { title: 'A' },
                  }
                : null,
          },
        });
      }
      if (variables.after === null) {
        return page([{ path: 'content/posts/a.mdx', title: 'A' }], 'c1');
      }
      if (answerSecondPage) return answerSecondPage();
      return page([{ path: 'content/posts/b.mdx' }], null);
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  const read = (
    op: string,
    input: Record<string, unknown>,
    { token = 'id-token', handler = readHandler } = {}
  ) =>
    handler(
      new Request(`http://tina.local/api/tina/${op}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(input),
      })
    );

  const contentCalls = (fetchMock: ReturnType<typeof stubReads>) =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith(contentUrl('abc', ''))
    );

  it.each([
    ['content/get', { collection: 'post', path: 'content/posts/a.mdx' }],
    ['content/list', { collection: 'post' }],
  ])('answers %s with no session with 401', async (op, input) => {
    const fetchMock = stubReads();
    const response = await read(op, input, { token: '' });
    expect(response.status).toBe(401);
    expect(contentCalls(fetchMock)).toEqual([]);
  });

  it.each(['content/get', 'media/get'])(
    'answers %s with the document, read with the editor token on the default branch',
    async (op) => {
      const fetchMock = stubReads();
      const response = await read(op, {
        collection: 'post',
        path: 'content/posts/a.mdx',
      });
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        path: 'content/posts/a.mdx',
        document: { title: 'A' },
        revision: 'r1',
      });
      const [call] = contentCalls(fetchMock);
      expect(call?.[0]).toBe(contentUrl('abc', 'main'));
      expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe(
        'Bearer id-token'
      );
    }
  );

  it('gives a read a deadline, and a write none', async () => {
    const fetchMock = stubReads();
    await read('content/get', {
      collection: 'post',
      path: 'content/posts/a.mdx',
    });
    await handler(saveRequest({ title: 'hi' }));
    const bodyOf = ([, init]: (typeof fetchMock.mock.calls)[number]) =>
      String(init?.body);
    const contentRead = contentCalls(fetchMock).find((call) =>
      bodyOf(call).includes('document(')
    );
    const contentWrite = fetchMock.mock.calls.find((call) =>
      bodyOf(call).includes('updateDocument')
    );
    expect(contentRead?.[1]?.signal).toBeDefined();
    expect(contentWrite?.[1]?.signal).toBeUndefined();
  });

  it('ends a read whose body stalls instead of holding the call', async () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(20));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url === `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`) {
          return Response.json({ role: 'editor', defaultBranch: 'main' });
        }
        if (url.startsWith(TINACLOUD_IDENTITY_URL)) {
          return tinaCloudIdentity(url);
        }
        return new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener('abort', () =>
                controller.error(init.signal?.reason)
              );
            },
          })
        );
      })
    );
    const response = await read('content/get', {
      collection: 'post',
      path: 'content/posts/a.mdx',
    });
    expect(response.status).not.toBe(200);
    vi.restoreAllMocks();
  });

  it('answers content/get for a missing path with null', async () => {
    stubReads();
    const response = await read('content/get', {
      collection: 'post',
      path: 'content/posts/missing.mdx',
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it('answers content/list with every page of the collection', async () => {
    const fetchMock = stubReads();
    const response = await read('content/list', { collection: 'post' });
    expect(response.status).toBe(200);
    const connection = await response.json();
    expect(connection.edges.map(({ node }: { node: unknown }) => node)).toEqual(
      [
        { path: 'content/posts/a.mdx', title: 'A' },
        { path: 'content/posts/b.mdx' },
      ]
    );
    expect(connection.totalCount).toBe(2);
    const calls = contentCalls(fetchMock);
    expect(calls).toHaveLength(2);
    for (const [, init] of calls) {
      expect(new Headers(init?.headers).get('Authorization')).toBe(
        'Bearer id-token'
      );
    }
  });

  it('answers a branch TinaCloud does not know with branch-not-found', async () => {
    stubReads();
    const response = await read('content/get', {
      collection: 'post',
      path: 'content/posts/a.mdx',
      branch: 'gone',
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: {
        code: 'branch-not-found',
        message: "This branch doesn't exist. Choose another branch.",
      },
    });
  });

  it('answers a token that TinaCloud refuses mid-list with unauthorized', async () => {
    stubReads(() => new Response('', { status: 401 }));
    const response = await read('content/list', { collection: 'post' });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: {
        code: 'unauthorized',
        message: 'Your session has ended. Sign in again.',
      },
    });
  });

  it('answers a foreign page cursor with validation', async () => {
    stubReads();
    const response = await read('content/list', {
      collection: 'post',
      query: { after: 'foreign' },
    });
    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      error: { code: 'validation', message: 'The page cursor is not valid.' },
    });
  });

  it.each([
    ['content/get', { collection: 'post', path: 'content/posts/a.mdx' }],
    ['content/list', { collection: 'post' }],
  ])(
    'answers %s with the generic 500 under another auth provider',
    async (op, input) => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const fetchMock = stubReads();
      const otherAuth = createRpcHandler({
        plugins: [
          tinaCloud({ clientId: 'abc' }),
          definePlugin({
            name: 'test:auth',
            provides: ['auth'],
            overrides: [{ capability: 'auth' }],
            server: async () => ({
              default: defineServerPlugin({
                getSession: async () => ({
                  identity: { id: toUserId('ada') },
                  roles: ['admin'],
                }),
              }),
            }),
          }),
        ],
        schema: { collections: [{ name: 'post', format: 'mdx', fields: [] }] },
      });
      const response = await read(op, input, { handler: otherAuth });
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({
        error: { code: 'op-failed', message: 'Operation failed.' },
      });
      expect(fetchMock).not.toHaveBeenCalled();
      consoleError.mockRestore();
    }
  );

  describe('with another plugin that overrides content', () => {
    const overriding = (ops: Record<string, () => Promise<unknown>>) =>
      createRpcHandler({
        plugins: [
          tinaCloud({ clientId: 'abc' }),
          definePlugin({
            name: 'test:content',
            provides: ['content'],
            overrides: [{ capability: 'content' }],
            server: async () => ({ default: ops }),
          }),
        ],
        schema: { collections: [{ name: 'post', format: 'mdx', fields: [] }] },
      });
    const input = { collection: 'post', path: 'content/posts/a.mdx' };

    it('routes content/get to that plugin and answers media/get with 404', async () => {
      const fetchMock = stubReads();
      const handler = overriding({ get: async () => ({ from: 'override' }) });

      const content = await read('content/get', input, { handler });
      expect(content.status).toBe(200);
      expect(await content.json()).toEqual({ from: 'override' });

      const media = await read('media/get', input, { handler });
      expect(media.status).toBe(404);
      expect(contentCalls(fetchMock)).toEqual([]);
    });

    it('answers content/get with 404 when that plugin has no get', async () => {
      const fetchMock = stubReads();
      const handler = overriding({ remove: async () => null });
      const response = await read('content/get', input, { handler });
      expect(response.status).toBe(404);
      expect(contentCalls(fetchMock)).toEqual([]);
    });
  });
});
