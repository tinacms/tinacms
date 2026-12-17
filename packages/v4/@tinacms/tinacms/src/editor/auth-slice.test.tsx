import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { type ReactNode, memo } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { type AuthUser, toUserId } from '../core/auth/contract';
import { createFieldRegistry } from '../core/field/registry';
import { createFormHookRegistry } from '../core/form/hooks';
import {
  type PluginManifest,
  definePlugin,
  resolveClientSegments,
} from '../core/plugin';
import { createScreenRegistry } from '../core/screen/registry';
import { createGlobalNav } from '../core/slot/global-nav';
import { createValidatorRegistry } from '../core/validator/registry';
import { createTinaStore } from '../store/create-store';
import { testAuthPlugin } from '../test/test-auth-plugin';
import {
  returnFromTinaCloud,
  tinaCloudIdentity,
} from '../test/tinacloud-login';
import { tinaCloud } from '../plugins/tinacloud/tinacloud.plugin';
import { type TinaRuntime, TinaRuntimeContext } from './context';
import { useOptionalAuthSlice, useRpcClient } from './hooks';

const bootRuntime = async (plugins: PluginManifest[]): Promise<TinaRuntime> => {
  const resolved = await resolveClientSegments(plugins);
  const screens = createScreenRegistry(resolved, plugins);
  return {
    registry: createFieldRegistry(resolved),
    validators: createValidatorRegistry(resolved),
    hooks: createFormHookRegistry(resolved),
    serverHooks: new Set(),
    customValidators: new Set(),
    rpcUrl: '/api/tina',
    store: createTinaStore(resolved),
    schema: { collections: [] },
    screens,
    globalNav: createGlobalNav(resolved, plugins, screens),
  };
};

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const wrapperFor = (runtime: TinaRuntime) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TinaRuntimeContext value={runtime}>{children}</TinaRuntimeContext>
    </QueryClientProvider>
  );
};

const boot = async (plugins: PluginManifest[]) => {
  const runtime = await bootRuntime(plugins);
  const authorizations: (string | null)[] = [];
  const { result } = renderHook(
    () => ({
      auth: useOptionalAuthSlice(),
      rpc: useRpcClient<{ search: { query: () => Promise<unknown> } }>({
        url: 'http://tina.local/api/tina',
        fetch: async (input, init) => {
          authorizations.push(
            new Request(input, init).headers.get('authorization')
          );
          return Response.json([]);
        },
      }),
    }),
    { wrapper: wrapperFor(runtime) }
  );
  return { result, authorizations };
};

const authPluginWith = (slice: Record<string, unknown>) =>
  definePlugin({
    name: 'test:malformed-auth',
    provides: ['auth'],
    client: async () => ({ default: { slice: () => slice } }),
  });

const ada: AuthUser = { id: toUserId('ada'), name: 'Ada' };
const grace: AuthUser = { id: toUserId('grace'), name: 'Grace' };
const sessionMembers = {
  getToken: async () => 'x',
  login: async () => {},
  logout: async () => {},
};

describe('useOptionalAuthSlice', () => {
  it.each([
    ['signed-in with no user', { status: 'signed-in', user: null }],
    ['signed-in with no roles', { status: 'signed-in', user: ada }],
    ['forbidden with no user', { status: 'forbidden', user: null }],
    [
      'a LoginScreen that is not a component',
      { status: 'signed-out', user: null, LoginScreen: 'Sign in' },
    ],
    [
      'a LoginScreen that is an element',
      { status: 'signed-out', user: null, LoginScreen: <p>Sign in</p> },
    ],
  ])('names the capability when the slice is %s', async (_case, state) => {
    const runtime = await bootRuntime([
      authPluginWith({ ...sessionMembers, ...state }),
    ]);
    expect(() =>
      renderHook(() => useOptionalAuthSlice(), {
        wrapper: wrapperFor(runtime),
      })
    ).toThrow(/auth-capability-malformed/);
  });

  it('accepts a memo component as LoginScreen', async () => {
    const LoginScreen = memo(() => <p>Sign in</p>);
    const runtime = await bootRuntime([
      authPluginWith({
        ...sessionMembers,
        status: 'signed-out',
        user: null,
        LoginScreen,
      }),
    ]);
    const { result } = renderHook(() => useOptionalAuthSlice(), {
      wrapper: wrapperFor(runtime),
    });
    expect(result.current?.LoginScreen).toBe(LoginScreen);
  });

  it('carries the roles of the editor once they sign in', async () => {
    const { result } = await boot([testAuthPlugin('test:auth', ada)]);
    await act(() => result.current.auth?.login());
    expect(result.current.auth).toMatchObject({
      status: 'signed-in',
      user: ada,
      roles: ['editor'],
    });
  });
});

describe('useRpcClient', () => {
  it("attaches the auth slice's token once the editor signs in", async () => {
    const { result, authorizations } = await boot([
      testAuthPlugin('test:auth', ada),
    ]);
    await result.current.rpc.search.query();
    await act(() => result.current.auth?.login());
    await result.current.rpc.search.query();
    expect(authorizations).toEqual([null, 'Bearer test:auth-token']);
  });

  it('takes the token from an overriding provider with no core change', async () => {
    const { result, authorizations } = await boot([
      testAuthPlugin('test:auth', ada),
      testAuthPlugin('acme:auth', grace, [{ capability: 'auth' }]),
    ]);
    await act(() => result.current.auth?.login());
    await result.current.rpc.search.query();
    expect(result.current.auth?.user).toEqual(grace);
    expect(authorizations).toEqual(['Bearer acme:auth-token']);
  });

  it('sends no token when the auth plugin has no server segment', async () => {
    const { result, authorizations } = await boot([
      { ...testAuthPlugin('test:auth', ada), server: undefined },
    ]);
    await act(() => result.current.auth?.login());
    await result.current.rpc.search.query();
    expect(result.current.auth?.status).toBe('signed-in');
    expect(authorizations).toEqual([null]);
  });

  it('sends the TinaCloud token to the site', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        tinaCloudIdentity(url, {}, init)
      )
    );
    returnFromTinaCloud();
    const { result, authorizations } = await boot([
      tinaCloud({ clientId: 'abc' }),
    ]);
    await vi.waitFor(() =>
      expect(result.current.auth?.status).toBe('signed-in')
    );
    await result.current.rpc.search.query();
    expect(result.current.auth?.status).toBe('signed-in');
    expect(authorizations).toEqual(['Bearer id-token']);
  });
});
