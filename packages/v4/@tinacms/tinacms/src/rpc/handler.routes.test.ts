import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import type { TinaSchema } from '../config';
import { definePlugin } from '../core/plugin';
import type { RouteHandler } from '../core/route/contract';
import {
  type Session,
  defineServerPlugin,
  protectedOp,
  publicRoute,
  requestContext,
  toUserId,
  use,
} from '../server';
import { serverRuntimeStorage } from '../server/runtime-storage';
import { createRpcHandler } from './handler';
import { type RpcProxy, RpcError } from './proxy';

const schema: TinaSchema = { collections: [] };

const sessionsByToken: Record<string, Session> = {
  'editor-token': { identity: { id: toUserId('eli') }, roles: ['editor'] },
  'viewer-token': { identity: { id: toUserId('vic') }, roles: ['viewer'] },
};

const getSession = vi.fn(async (request: Request) => {
  const token = /^Bearer (\S+)$/i.exec(
    request.headers.get('authorization') ?? ''
  )?.[1];
  return (token && sessionsByToken[token]) || null;
});

const authPlugin = definePlugin({
  name: 'test-auth',
  provides: ['auth'],
  server: async () => ({
    default: defineServerPlugin({
      getSession,
      rolePermissions: async (role: string) =>
        role === 'editor' ? ['tools:run', 'tools:admin'] : [],
    }),
  }),
});

const seen: {
  method: string;
  path: string;
  body: string;
  ct: string | null;
}[] = [];

const echoRoute: RouteHandler = async (request) => {
  seen.push({
    method: request.method,
    path: new URL(request.url).pathname,
    body: await request.text(),
    ct: request.headers.get('content-type'),
  });
  return new Response('route', { status: 299 });
};

const routePlugin = (
  name: string,
  handler: RouteHandler = echoRoute,
  extra: Partial<Parameters<typeof definePlugin>[0]> = {}
) =>
  definePlugin({
    name,
    routes: ['x'],
    server: async () => ({
      default: defineServerPlugin({ routes: { x: publicRoute(handler) } }),
    }),
    ...extra,
  });

const toolsPlugin = definePlugin({
  name: 'tools',
  requires: { permission: 'tools:run' },
  server: async () => ({
    default: defineServerPlugin({
      ping: async (input: { value: string }) => ({
        pong: input.value,
        authorization: requestContext().request.headers.get('authorization'),
        origin: requestContext().request.headers.get('origin'),
        fetchSite: requestContext().request.headers.get('sec-fetch-site'),
        session: requestContext().session?.identity.id ?? null,
      }),
      admin: protectedOp({ permission: 'tools:admin' }, async () => 'ok'),
      explode: async () => {
        throw new Error('secret internals');
      },
    }),
  }),
});

type ToolSegments = {
  tools: {
    ping: (input: { value: string }) => Promise<{
      pong: string;
      authorization: string | null;
      origin: string | null;
      fetchSite: string | null;
      session: string | null;
    }>;
    admin: () => Promise<string>;
    explode: () => Promise<never>;
  };
};

const request = (
  path: string,
  init: RequestInit & { token?: string } = {}
): Request => {
  const headers = new Headers(init.headers);
  if (init.token) headers.set('authorization', `Bearer ${init.token}`);
  return new Request(`http://tina.local${path}`, { ...init, headers });
};

afterEach(() => {
  seen.length = 0;
  vi.restoreAllMocks();
});

describe('server segment routes on createRpcHandler', () => {
  it('sends every request at or below <rpcUrl>/x to the route, any method and content type', async () => {
    const handler = createRpcHandler({
      plugins: [routePlugin('route-plugin')],
      schema,
    });
    const cases: [string, RequestInit][] = [
      ['/api/tina/x', { method: 'GET' }],
      ['/api/tina/x/', { method: 'GET' }],
      ['/api/tina/x/a/b?q=1', { method: 'GET' }],
      [
        '/api/tina/x/y',
        {
          method: 'POST',
          body: '{"a":1}',
          headers: { 'content-type': 'application/json' },
        },
      ],
      [
        '/api/tina/x',
        {
          method: 'POST',
          body: 'a=1',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
        },
      ],
      ['/api/tina/x', { method: 'DELETE' }],
    ];
    for (const [path, init] of cases) {
      expect((await handler(request(path, init))).status).toBe(299);
    }
    expect(seen.map(({ method, path }) => `${method} ${path}`)).toEqual([
      'GET /api/tina/x',
      'GET /api/tina/x/',
      'GET /api/tina/x/a/b',
      'POST /api/tina/x/y',
      'POST /api/tina/x',
      'DELETE /api/tina/x',
    ]);
    expect(seen[3].body).toBe('{"a":1}');
    expect(seen[4].ct).toBe('application/x-www-form-urlencoded');
  });

  it('does not send <rpcUrl>/xy to the route', async () => {
    const handler = createRpcHandler({
      plugins: [routePlugin('route-plugin')],
      schema,
    });
    const response = await handler(request('/api/tina/xy', { method: 'GET' }));
    expect(response.status).toBe(405);
    expect(seen).toEqual([]);
  });

  it('mounts at the configured rpcUrl, and at /api/tina without one', async () => {
    const mounted = createRpcHandler({
      plugins: [routePlugin('route-plugin')],
      schema,
      rpcUrl: '/cms/rpc',
    });
    expect(
      (await mounted(request('/cms/rpc/x', { method: 'GET' }))).status
    ).toBe(299);
    expect(
      (await mounted(request('/api/tina/x', { method: 'GET' }))).status
    ).toBe(405);
  });

  it('matches the route under any prefix when no rpcUrl is set, and hands it that mount', async () => {
    const urls: string[] = [];
    const handler = createRpcHandler({
      plugins: [
        routePlugin('route-plugin', async (_request, route) => {
          urls.push(route.url.href);
          return new Response('route', { status: 299 });
        }),
      ],
      schema,
    });
    for (const path of ['/cms/api/x', '/cms/api/x/', '/cms/api/x/a/b']) {
      expect((await handler(request(path, { method: 'GET' }))).status).toBe(
        299
      );
    }
    expect(new Set(urls)).toEqual(new Set(['http://tina.local/cms/api/x']));
    expect(
      (await handler(request('/cms/api/xy', { method: 'GET' }))).status
    ).toBe(405);
  });

  it('keeps a pinned rpcUrl exact', async () => {
    const handler = createRpcHandler({
      plugins: [routePlugin('route-plugin')],
      schema,
      rpcUrl: '/cms/rpc',
    });
    expect(
      (await handler(request('/other/cms/rpc/x', { method: 'GET' }))).status
    ).toBe(405);
  });

  it('answers an unknown GET with 405 and composes nothing', async () => {
    const server = vi.fn(async () => ({
      default: defineServerPlugin({ routes: { x: publicRoute(echoRoute) } }),
    }));
    const onInit = vi.fn();
    const handler = createRpcHandler({
      plugins: [definePlugin({ name: 'lazy', routes: ['x'], server, onInit })],
      schema,
    });
    const response = await handler(
      request('/api/tina/unknown/path', { method: 'GET' })
    );
    expect(response.status).toBe(405);
    expect(server).not.toHaveBeenCalled();
    expect(onInit).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a handler not wrapped in publicRoute()',
      definePlugin({
        name: 'bare',
        routes: ['x'],
        server: async () => ({
          default: defineServerPlugin({ routes: { x: echoRoute } }),
        }),
      }),
      /"bare".*"x".*publicRoute/,
    ],
    [
      'a listed route with no handler',
      definePlugin({
        name: 'missing',
        routes: ['x'],
        server: async () => ({ default: defineServerPlugin({ routes: {} }) }),
      }),
      /"missing".*"x".*no handler/,
    ],
    [
      'a handler with no listed name',
      definePlugin({
        name: 'unlisted',
        routes: ['x'],
        server: async () => ({
          default: defineServerPlugin({
            routes: { x: publicRoute(echoRoute), y: publicRoute(echoRoute) },
          }),
        }),
      }),
      /"unlisted".*"y".*does not list/,
    ],
  ])('fails to compose with %s', async (_name, plugin, logged) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = createRpcHandler({ plugins: [plugin], schema });
    const response = await handler(request('/api/tina/x', { method: 'GET' }));
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({
      error: { code: 'runtime-compose-failed' },
    });
    expect(String(log.mock.calls[0]?.[1])).toMatch(logged);
  });

  it('answers a route request with no schema 500, and still serves ops', async () => {
    const handler = createRpcHandler({
      plugins: [authPlugin, toolsPlugin, routePlugin('needs')],
    });
    const response = await handler(request('/api/tina/x', { method: 'GET' }));
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: {
        code: 'route-needs-schema',
        message: 'Pass the config schema to mountHandler.',
      },
    });
    const op = await handler(
      request('/api/tina/tools/ping', {
        method: 'POST',
        token: 'editor-token',
        headers: { 'content-type': 'application/json' },
        body: '{"value":"a"}',
      })
    );
    expect(op.status).toBe(200);
    expect(seen).toEqual([]);
  });

  it.each([
    ['two plugins list the same route', ['x', 'x'], /"one" and "two".*"x"/],
    ['a route named after a capability', ['content'], /"content" capability/],
    [
      'a route named session',
      ['session'],
      /Plugin "one" lists the route "session", but "session" is already the namespace of the core session ops\./,
    ],
    ['a route named after a plugin with ops', ['tools'], /plugin "tools"/],
  ])('fails to compose when %s', async (_name, names, logged) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plugins = names.map((name, index) =>
      definePlugin({
        name: index === 0 ? 'one' : 'two',
        routes: [name],
        server: async () => ({
          default: defineServerPlugin({
            routes: { [name]: publicRoute(echoRoute) },
          }),
        }),
      })
    );
    const handler = createRpcHandler({
      plugins: [toolsPlugin, ...plugins],
      schema,
    });
    const response = await handler(
      request(`/api/tina/${names[0]}/z`, { method: 'GET' })
    );
    expect(response.status).toBe(500);
    expect(String(log.mock.calls[0]?.[1])).toMatch(logged);
  });

  it('composes again after a failed compose', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let attempt = 0;
    const handler = createRpcHandler({
      plugins: [
        definePlugin({
          name: 'flaky',
          routes: ['x'],
          server: async () => {
            attempt += 1;
            if (attempt === 1) throw new Error('first import fails');
            return {
              default: defineServerPlugin({
                routes: { x: publicRoute(echoRoute) },
              }),
            };
          },
        }),
      ],
      schema,
    });
    const get = () => handler(request('/api/tina/x', { method: 'GET' }));
    expect((await get()).status).toBe(500);
    expect((await get()).status).toBe(299);
  });

  it('keeps routes out of the op map and out of use()', async () => {
    const handler = createRpcHandler({
      plugins: [
        authPlugin,
        definePlugin({
          name: 'mixed',
          routes: ['x'],
          server: async () => ({
            default: defineServerPlugin({
              routes: { x: publicRoute(echoRoute) },
              hello: async () => 'hi',
              namespaces: async () =>
                Object.keys(use('mixed')).sort().join(','),
            }),
          }),
        }),
      ],
      schema,
    });
    const post = (path: string) =>
      handler(
        request(path, {
          method: 'POST',
          token: 'editor-token',
          headers: { 'content-type': 'application/json' },
        })
      );
    expect((await post('/api/tina/mixed/routes')).status).toBe(404);
    expect(await (await post('/api/tina/mixed/namespaces')).json()).toBe(
      'hello,namespaces'
    );
  });

  it('mounts no op namespace for a plugin with routes only', async () => {
    let namespaces: string[] = [];
    const handler = createRpcHandler({
      plugins: [
        routePlugin('routes-only', async () => {
          namespaces = [
            ...(serverRuntimeStorage.getStore()?.segmentsByNamespace.keys() ??
              []),
          ];
          return new Response('ok');
        }),
        toolsPlugin,
      ],
      schema,
    });
    await handler(request('/api/tina/x', { method: 'GET' }));
    expect(namespaces).toEqual(['tools']);
  });

  it('answers a throw inside a route with a generic 500 that hides the message', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = createRpcHandler({
      plugins: [
        routePlugin('thrower', async () => {
          throw new Error('secret internals');
        }),
      ],
      schema,
    });
    const response = await handler(
      request('/api/tina/x', { method: 'GET', token: 'editor-token' })
    );
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual({
      error: { code: 'op-failed', message: 'Operation failed.' },
    });
    expect(body).not.toContain('secret');
    expect(JSON.stringify(log.mock.calls)).not.toContain('editor-token');
  });
});

describe('route.as() on createRpcHandler', () => {
  // A route that calls one op through the caller and reports the outcome.
  const callerRoute =
    (
      call: (server: RpcProxy<ToolSegments>) => Promise<unknown>
    ): RouteHandler =>
    async (request, route) => {
      const caller = await route.as<ToolSegments>(request);
      if (!caller) return Response.json({ caller: null });
      try {
        return Response.json({ result: await call(caller.server) });
      } catch (cause) {
        if (cause instanceof RpcError) {
          return Response.json({
            error: {
              status: cause.status,
              code: cause.code,
              message: cause.message,
            },
          });
        }
        throw cause;
      }
    };

  const handlerWith = (
    call: (server: RpcProxy<ToolSegments>) => Promise<unknown>
  ) =>
    createRpcHandler({
      plugins: [authPlugin, toolsPlugin, routePlugin('r', callerRoute(call))],
      schema,
    });

  it.each([
    ['no bearer token', undefined],
    ['an unknown token', 'nobody'],
  ])('returns null for %s', async (_name, token) => {
    const handler = handlerWith((server) => server.tools.ping({ value: 'a' }));
    const response = await handler(
      request('/api/tina/x', { method: 'POST', token })
    );
    expect(await response.json()).toEqual({ caller: null });
  });

  it('answers a generic 500 when getSession throws, and no content', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    getSession.mockRejectedValueOnce(new Error('identity is down'));
    const handler = handlerWith((server) => server.tools.ping({ value: 'a' }));
    const response = await handler(
      request('/api/tina/x', { method: 'POST', token: 'editor-token' })
    );
    expect(response.status).toBe(500);
    const body = await response.text();
    expect(body).not.toContain('identity is down');
    expect(body).not.toContain('editor-token');
    expect(JSON.stringify(log.mock.calls)).not.toContain('editor-token');
  });

  it('runs an op in-process with the bearer token, the session and no browser headers', async () => {
    const handler = handlerWith((server) => server.tools.ping({ value: 'a' }));
    const response = await handler(
      request('/api/tina/x', {
        method: 'POST',
        token: 'editor-token',
        headers: {
          origin: 'https://evil.example',
          'sec-fetch-site': 'cross-site',
        },
      })
    );
    expect(await response.json()).toEqual({
      result: {
        pong: 'a',
        authorization: 'Bearer editor-token',
        origin: null,
        fetchSite: null,
        session: 'eli',
      },
    });
  });

  it.each([
    [
      'the plugin-level requires',
      'viewer-token',
      (server: RpcProxy<ToolSegments>) => server.tools.ping({ value: 'a' }),
      '/api/tina/tools/ping',
    ],
    [
      'an op permission',
      'viewer-token',
      (server: RpcProxy<ToolSegments>) => server.tools.admin(),
      '/api/tina/tools/admin',
    ],
  ])(
    'refuses as an HTTP RPC call does, for %s',
    async (_name, token, call, path) => {
      const handler = handlerWith(call);
      const viaRoute = await (
        await handler(request('/api/tina/x', { method: 'POST', token }))
      ).json();
      const viaHttp = await handler(
        request(path, {
          method: 'POST',
          token,
          headers: { 'content-type': 'application/json' },
          body: '{"value":"a"}',
        })
      );
      const httpBody = (await viaHttp.json()) as {
        error: { code: string; message: string };
      };
      expect(viaRoute).toEqual({
        error: {
          status: viaHttp.status,
          code: httpBody.error.code,
          message: httpBody.error.message,
        },
      });
      expect(viaHttp.status).toBe(403);
    }
  );

  it('surfaces a throwing op as a generic RpcError, as RPC does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const handler = handlerWith((server) => server.tools.explode());
    const response = await handler(
      request('/api/tina/x', { method: 'POST', token: 'editor-token' })
    );
    expect(await response.json()).toEqual({
      error: { status: 500, code: 'op-failed', message: 'Operation failed.' },
    });
  });
});

describe('the route types', () => {
  it('keeps `routes` off every RpcProxy namespace', () => {
    type Segments = {
      tools: {
        routes: Record<string, RouteHandler>;
        ping: () => Promise<string>;
      };
    };
    expectTypeOf<keyof RpcProxy<Segments>['tools']>().toEqualTypeOf<'ping'>();
  });

  it('accepts auth.authorizationServer on a manifest, as a string only', () => {
    definePlugin({
      name: 'typed-auth',
      provides: ['auth'],
      auth: { authorizationServer: 'https://x' },
    });
    definePlugin({
      name: 'wrong-auth',
      provides: ['auth'],
      // @ts-expect-error authorizationServer is a string
      auth: { authorizationServer: 1 },
    });
  });
});

describe('route checks added in round 2', () => {
  it('returns no caller for a request with no bearer token, even when getSession accepts it', async () => {
    const cookieSession = vi.fn(async () => ({
      identity: { id: toUserId('cook') },
      roles: ['editor'],
    }));
    const handler = createRpcHandler({
      plugins: [
        definePlugin({
          name: 'cookie-auth',
          provides: ['auth'],
          server: async () => ({
            default: defineServerPlugin({ getSession: cookieSession }),
          }),
        }),
        routePlugin('r', async (request, route) =>
          Response.json({ caller: (await route.as(request)) !== null })
        ),
      ],
      schema,
    });
    const response = await handler(
      request('/api/tina/x', { method: 'POST', headers: { cookie: 'sid=1' } })
    );
    expect(await response.json()).toEqual({ caller: false });
    expect(cookieSession).not.toHaveBeenCalled();
  });

  it.each(['', '.', '..', 'a/b', 'a b', 'ä'])(
    'fails to compose a route named %j',
    async (name) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const handler = createRpcHandler({
        plugins: [
          definePlugin({
            name: 'odd',
            routes: [name, 'x'],
            server: async () => ({
              default: defineServerPlugin({
                routes: {
                  [name]: publicRoute(echoRoute),
                  x: publicRoute(echoRoute),
                },
              }),
            }),
          }),
        ],
        schema,
      });
      const response = await handler(request('/api/tina/x', { method: 'GET' }));
      expect(response.status).toBe(500);
      expect(String(log.mock.calls[0]?.[1])).toMatch(
        /"odd" lists the route .*one path segment/
      );
    }
  );
});
