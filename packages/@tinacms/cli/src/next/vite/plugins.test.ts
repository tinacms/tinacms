import { type Mock, beforeEach, describe, expect, it, vi } from 'vitest';
import { devServerEndPointsPlugin } from './plugins';

/**
 * Middleware-layer regression test for the cross-origin write flaw: because
 * `cors` only sets headers and multipart uploads skip the CORS preflight, an
 * attacker page could otherwise drive a state-changing request to completion.
 * These tests exercise the real `devServerEndPointsPlugin` middleware and
 * assert disallowed cross-origin writes are rejected with a 403 before they
 * reach the handlers.
 */

// jest.mock factories may only reference vars prefixed with `mock`.
const { mockHandlePost } = vi.hoisted(() => ({
  mockHandlePost: vi.fn(async (_req: any, res: any) => {
    res.statusCode = 200;
    res.end(JSON.stringify({ success: true }));
  }),
}));
const { mockHandleDelete } = vi.hoisted(() => ({
  mockHandleDelete: vi.fn(async (_req: any, res: any) => {
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true }));
  }),
}));
const { mockHandleList } = vi.hoisted(() => ({
  mockHandleList: vi.fn(),
}));
const { mockHandleRename } = vi.hoisted(() => ({
  mockHandleRename: vi.fn(async (_req: any, res: any) => {
    res.statusCode = 200;
    res.end(JSON.stringify({ success: true }));
  }),
}));
const { mockSearchPut } = vi.hoisted(() => ({
  mockSearchPut: vi.fn(async (_req: any, res: any) => {
    res.statusCode = 200;
    res.end('{}');
  }),
}));

vi.mock('../commands/dev-command/server/media', () => ({
  createMediaRouter: () => ({
    handlePost: mockHandlePost,
    handleDelete: mockHandleDelete,
    handleList: mockHandleList,
    handleRename: mockHandleRename,
  }),
  parseMediaFolder: (s: string) => s,
}));

// Vite is ESM-only, and jest's module registry cannot load it.
vi.mock('vite', () => ({ transformWithEsbuild: vi.fn() }));

vi.mock('../commands/dev-command/server/searchIndex', () => ({
  createSearchIndexRouter: () => ({
    put: mockSearchPut,
    get: vi.fn(),
    del: vi.fn(),
  }),
}));

// `virtual` because @tinacms/graphql isn't resolvable here without a build.
vi.mock(
  '@tinacms/graphql',
  () => ({ resolve: vi.fn(async () => ({ data: {} })) }),
  { virtual: true }
);

// Reference to the mocked resolver (same module instance plugins.ts uses).
import { resolve as gqlResolve } from '@tinacms/graphql';
const mockGqlResolve = gqlResolve as unknown as Mock;

type FakeRes = {
  statusCode: number;
  ended: boolean;
  body?: string;
  end: (body?: string) => void;
};

const makeRes = (): FakeRes => ({
  statusCode: 200,
  ended: false,
  end(body?: string) {
    this.ended = true;
    this.body = body;
  },
});

const makeConfigManager = (allowedOrigins?: (string | RegExp)[]) =>
  ({
    rootPath: '/tmp/project-root',

    config: {
      media: { tina: { publicFolder: 'public', mediaRoot: 'uploads' } },
      server: { allowedOrigins },
    },
  }) as any;

// Returns the request-handling middleware (registered last, after `cors`
// and `bodyParser`).
const getRequestMiddleware = (allowedOrigins?: (string | RegExp)[]) => {
  const plugin = devServerEndPointsPlugin({
    configManager: makeConfigManager(allowedOrigins),
    apiURL: 'http://localhost:4001',
    database: {} as any,
    searchIndex: {},
    databaseLock: async (fn) => fn(),
  });
  const middlewares: Function[] = [];
  const server: any = {
    middlewares: { use: (fn: Function) => middlewares.push(fn) },
  };
  // @ts-ignore - configureServer only needs the `middlewares` shape here.
  plugin.configureServer(server);
  return middlewares[middlewares.length - 1];
};

const invoke = async (
  mw: Function,
  req: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: any;
  }
) => {
  const res = makeRes();
  const next = vi.fn();
  await mw({ method: 'GET', headers: {}, ...req }, res, next);
  return { res, next };
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe('devServerEndPointsPlugin cross-origin gate', () => {
  describe('disallowed cross-origin state-changing requests', () => {
    it('rejects POST /media/upload with 403 before reaching the handler', async () => {
      const mw = getRequestMiddleware();
      const { res, next } = await invoke(mw, {
        url: '/media/upload/poc.txt',
        method: 'POST',
        headers: { origin: 'http://evil.test:8000' },
      });

      expect(res.statusCode).toBe(403);
      expect(res.body).toContain('Origin not allowed');
      expect(mockHandlePost).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects cross-origin DELETE /media before reaching the handler', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/media/uploads/poc.txt',
        method: 'DELETE',
        headers: { origin: 'https://evil.com' },
      });

      expect(res.statusCode).toBe(403);
      expect(mockHandleDelete).not.toHaveBeenCalled();
    });

    it('rejects cross-origin POST /media/rename before reaching the handler', async () => {
      const mw = getRequestMiddleware();
      const { res, next } = await invoke(mw, {
        url: '/media/rename',
        method: 'POST',
        headers: { origin: 'http://evil.test:8000' },
        body: { from: 'a.txt', to: 'b.txt' },
      });

      expect(res.statusCode).toBe(403);
      expect(res.body).toContain('Origin not allowed');
      expect(mockHandleRename).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    });

    it('rejects cross-origin POST /searchIndex before reaching the handler', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/searchIndex',
        method: 'POST',
        headers: { origin: 'https://evil.com' },
      });

      expect(res.statusCode).toBe(403);
      expect(mockSearchPut).not.toHaveBeenCalled();
    });

    it('rejects cross-origin POST /graphql before reaching the handler', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/graphql',
        method: 'POST',
        headers: { origin: 'https://evil.com' },
        body: { query: 'mutation { addPendingDocument }', variables: {} },
      });

      expect(res.statusCode).toBe(403);
      expect(mockGqlResolve).not.toHaveBeenCalled();
    });
  });

  describe('allowed requests reach the upload handler', () => {
    it('allows a request with no Origin header (curl / same-origin)', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/media/upload/ok.txt',
        method: 'POST',
        headers: {},
      });

      expect(res.statusCode).not.toBe(403);
      expect(mockHandlePost).toHaveBeenCalledTimes(1);
    });

    it('routes a localhost POST /media/rename to the rename handler', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/media/rename',
        method: 'POST',
        headers: { origin: 'http://localhost:3000' },
        body: { from: 'a.txt', to: 'b.txt' },
      });

      expect(res.statusCode).toBe(200);
      expect(mockHandleRename).toHaveBeenCalled();
      expect(mockHandlePost).not.toHaveBeenCalled();
      expect(mockHandleDelete).not.toHaveBeenCalled();
    });

    it('allows a localhost Origin', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/media/upload/ok.txt',
        method: 'POST',
        headers: { origin: 'http://localhost:3000' },
      });

      expect(res.statusCode).not.toBe(403);
      expect(mockHandlePost).toHaveBeenCalledTimes(1);
    });

    it('allows an Origin configured via server.allowedOrigins', async () => {
      const mw = getRequestMiddleware(['https://my-codespace.github.dev']);
      const { res } = await invoke(mw, {
        url: '/media/upload/ok.txt',
        method: 'POST',
        headers: { origin: 'https://my-codespace.github.dev' },
      });

      expect(res.statusCode).not.toBe(403);
      expect(mockHandlePost).toHaveBeenCalledTimes(1);
    });

    it('still blocks a disallowed Origin even when allowedOrigins is set', async () => {
      const mw = getRequestMiddleware(['https://my-codespace.github.dev']);
      const { res } = await invoke(mw, {
        url: '/media/upload/poc.txt',
        method: 'POST',
        headers: { origin: 'http://evil.test:8000' },
      });

      expect(res.statusCode).toBe(403);
      expect(mockHandlePost).not.toHaveBeenCalled();
    });

    it('allows a no-Origin POST /graphql to reach the resolver', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/graphql',
        method: 'POST',
        headers: {},
        body: { query: '{ __typename }', variables: {} },
      });

      expect(res.statusCode).not.toBe(403);
      expect(mockGqlResolve).toHaveBeenCalledTimes(1);
    });

    it('allows a localhost POST /graphql to reach the resolver', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/graphql',
        method: 'POST',
        headers: { origin: 'http://localhost:3000' },
        body: { query: '{ __typename }', variables: {} },
      });

      expect(res.statusCode).not.toBe(403);
      expect(mockGqlResolve).toHaveBeenCalledTimes(1);
    });

    it('does not gate GET /graphql (read), even cross-origin', async () => {
      const mw = getRequestMiddleware();
      const { res } = await invoke(mw, {
        url: '/graphql',
        method: 'GET',
        headers: { origin: 'https://evil.com' },
        body: { query: '{ __typename }', variables: {} },
      });

      expect(res.statusCode).not.toBe(403);
      expect(mockGqlResolve).toHaveBeenCalledTimes(1);
    });
  });
});

describe('devServerEndPointsPlugin media route matching', () => {
  it('routes DELETE of a "rename"-prefixed file to the delete handler', async () => {
    const mw = getRequestMiddleware();
    const { res } = await invoke(mw, {
      url: '/media/renamed-hero.jpg',
      method: 'DELETE',
      headers: { origin: 'http://localhost:3000' },
    });

    expect(res.statusCode).toBe(200);
    expect(mockHandleDelete).toHaveBeenCalledTimes(1);
    expect(mockHandleRename).not.toHaveBeenCalled();
  });

  it('routes DELETE of a file named exactly "rename" to the delete handler', async () => {
    const mw = getRequestMiddleware();
    const { res } = await invoke(mw, {
      url: '/media/rename',
      method: 'DELETE',
      headers: { origin: 'http://localhost:3000' },
    });

    expect(res.statusCode).toBe(200);
    expect(mockHandleDelete).toHaveBeenCalledTimes(1);
    expect(mockHandleRename).not.toHaveBeenCalled();
  });

  it('still gates a cross-origin DELETE of a "rename"-prefixed file', async () => {
    const mw = getRequestMiddleware();
    const { res, next } = await invoke(mw, {
      url: '/media/renamed-hero.jpg',
      method: 'DELETE',
      headers: { origin: 'http://evil.test:8000' },
    });

    expect(res.statusCode).toBe(403);
    expect(mockHandleDelete).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
  });

  it('matches the rename route with a query string attached', async () => {
    const mw = getRequestMiddleware();
    const { res } = await invoke(mw, {
      url: '/media/rename?branch=main',
      method: 'POST',
      headers: { origin: 'http://localhost:3000' },
      body: { from: 'a.txt', to: 'b.txt' },
    });

    expect(res.statusCode).toBe(200);
    expect(mockHandleRename).toHaveBeenCalledTimes(1);
    expect(mockHandleDelete).not.toHaveBeenCalled();
  });
});
