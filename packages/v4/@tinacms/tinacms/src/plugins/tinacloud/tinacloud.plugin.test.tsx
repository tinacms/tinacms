import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TinaAdmin } from '../../admin/admin';
import { asResolvedConfig } from '../../config';
import { MediaError } from '../../core/media/contract';
import { toUserId } from '../../core/auth/contract';
import { authTokenOf } from '../../core/auth/slice';
import {
  type PluginManifest,
  definePlugin,
  resolveClientSegments,
} from '../../core/plugin';
import { validateCapabilityGraph } from '../../core/resolve';
import { type TinaRuntime, TinaRuntimeContext } from '../../editor/context';
import {
  useContentSlice,
  useMediaSlice,
  useOptionalAuthSlice,
} from '../../editor/hooks';
import { createRpcHandler } from '../../rpc/handler';
import { defineServerPlugin } from '../../server';
import { createTinaStore } from '../../store/create-store';
import { testAuthPlugin } from '../../test/test-auth-plugin';
import {
  returnFromTinaCloud,
  tinaCloudIdentity,
  tinaCloudUser,
} from '../../test/tinacloud-login';
import { localContentPlugin } from '../content/local/local-content.plugin';
import { mediaManagerPlugin } from '../media-manager/media-manager.plugin';
import {
  TINACLOUD_ASSETS_URL,
  TINACLOUD_AUTHORIZATION_SERVER_URL,
  TINACLOUD_CONTENT_URL,
  TINACLOUD_IDENTITY_URL,
} from './client';
import { contentUrl } from './content/request';
import { tinaCloud } from './tinacloud.plugin';

const stubTinaCloud = (
  project: Record<string, unknown> = {
    defaultBranch: 'main',
    mediaBranch: 'main',
  }
) => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/oauth/token')) return tinaCloudIdentity(url, {}, init);
    if (url.endsWith('/currentUser')) return Response.json(tinaCloudUser);
    if (url.startsWith(TINACLOUD_IDENTITY_URL)) return Response.json(project);
    if (url.startsWith(TINACLOUD_CONTENT_URL)) {
      return Response.json({
        data: {
          collection: {
            documents: {
              edges: [],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      });
    }
    return Response.json({ files: [], directories: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const boot = async (
  plugins: PluginManifest[] = [
    tinaCloud({ clientId: 'abc' }),
    mediaManagerPlugin(),
  ]
) => {
  const store = createTinaStore(await resolveClientSegments(plugins));
  const runtime = { store, rpcUrl: '/api/tina' } as unknown as TinaRuntime;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>
      <TinaRuntimeContext value={runtime}>{children}</TinaRuntimeContext>
    </QueryClientProvider>
  );
  const { result } = renderHook(
    () => ({
      media: useMediaSlice(),
      auth: useOptionalAuthSlice(),
      content: useContentSlice(),
    }),
    { wrapper }
  );
  return { store, result };
};

const bootSignedIn = async () => {
  returnFromTinaCloud('code=the-code&state=the-state');
  const booted = await boot();
  await vi.waitFor(() =>
    expect(booted.result.current.auth?.status).toBe('signed-in')
  );
  return {
    store: booted.store,
    media: booted.result.current.media,
    content: booted.result.current.content,
  };
};

const listUrls = (fetchMock: ReturnType<typeof stubTinaCloud>) =>
  fetchMock.mock.calls
    .map(([url]) => url)
    .filter((url) => url.startsWith(TINACLOUD_ASSETS_URL));

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('tinaCloud()', () => {
  it('provides media, auth and content, with a server segment', () => {
    const plugin = tinaCloud({ clientId: 'abc' });
    expect(plugin.provides).toEqual(['media', 'auth', 'content']);
    expect(plugin.server).toBeTypeOf('function');
  });

  it("names TinaCloud's authorization server for clients outside the Admin UI", () => {
    expect(tinaCloud({ clientId: 'abc' }).auth).toEqual({
      authorizationServer: TINACLOUD_AUTHORIZATION_SERVER_URL,
    });
  });

  it('fails at boot next to another content plugin', () => {
    expect(() =>
      validateCapabilityGraph([
        tinaCloud({ clientId: 'abc' }),
        localContentPlugin(),
      ])
    ).toThrow('Two plugins provide the "content" capability.');
  });

  it('links the sidebar to the project in the TinaCloud dashboard, under Cloud', async () => {
    const segment = (await tinaCloud({ clientId: 'abc' }).client?.())?.default;
    expect(segment?.slots?.navGroups).toEqual([
      { id: 'tinacloud', label: 'Cloud', order: 100 },
    ]);
    expect(
      segment?.slots?.globalNav?.every(({ group }) => group === 'tinacloud')
    ).toBe(true);
    expect(
      segment?.slots?.globalNav?.map(({ label, target }) => ({ label, target }))
    ).toEqual([
      {
        label: 'Project Config',
        target: {
          kind: 'url',
          href: 'https://app.tina.io/projects/abc/overview',
        },
      },
      {
        label: 'User Management',
        target: {
          kind: 'url',
          href: 'https://app.tina.io/projects/abc/collaborators',
        },
      },
      {
        label: 'Support',
        target: { kind: 'url', href: 'https://tina.io/docs/r/support' },
      },
    ]);
  });

  it('returns the TinaCloud token from getToken once signed in', async () => {
    stubTinaCloud();
    const { store } = await bootSignedIn();
    expect(store.getState().auth).toMatchObject({ status: 'signed-in' });
    await expect(authTokenOf(store.getState())).resolves.toBe('id-token');
  });

  it("sends the auth slice's token on content requests after sign-in", async () => {
    const fetchMock = stubTinaCloud();
    const { content } = await bootSignedIn();
    await content.list('post');
    const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
    expect(url).toBe(contentUrl('abc', 'main'));
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer id-token'
    );
  });

  it('sends TinaCloud no token from a plugin that overrides auth', async () => {
    const fetchMock = stubTinaCloud();
    const { result } = await boot([
      tinaCloud({ clientId: 'abc' }),
      mediaManagerPlugin(),
      testAuthPlugin('acme', { id: toUserId('editor-1') }, [
        { capability: 'auth' },
      ]),
    ]);
    await act(() => result.current.auth?.login());
    const overridden = { detail: expect.stringContaining('overrides `auth`') };
    await expect(result.current.content.list('post')).rejects.toMatchObject(
      overridden
    );
    await expect(result.current.media.list('')).rejects.toMatchObject(
      overridden
    );
    const urls = fetchMock.mock.calls.map(([url]) => String(url));
    expect(urls.filter((url) => !url.endsWith('/session/permissions'))).toEqual(
      []
    );
  });

  it('mounts a media slice and a signed-out auth slice', async () => {
    const { result } = await boot();
    expect(Object.keys(result.current.media).sort()).toEqual([
      'delete',
      'features',
      'list',
      'resolveUrl',
      'upload',
    ]);
    expect(result.current.media.features).toEqual({
      search: true,
      extensionFilter: true,
      maxSize: 100 * 1024 * 1024,
    });
    expect(result.current.auth).toMatchObject({
      status: 'signed-out',
      user: null,
    });
  });

  it('fails media requests as unauthorized before sign-in', async () => {
    const fetchMock = stubTinaCloud();
    const { result } = await boot();
    const failure = await result.current.media
      .list('')
      .catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(MediaError);
    expect(failure).toMatchObject({ code: 'unauthorized' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends the auth slice's token on media requests after sign-in", async () => {
    const fetchMock = stubTinaCloud();
    const { media } = await bootSignedIn();
    await media.list('');
    const [, init] = fetchMock.mock.calls.at(-1) ?? [];
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      'Bearer id-token'
    );
  });

  it("uses the project's default branch when the store has no branch", async () => {
    const fetchMock = stubTinaCloud();
    const { media } = await bootSignedIn();
    await media.list('');
    expect(listUrls(fetchMock)).toEqual([
      `${TINACLOUD_ASSETS_URL}/v2/abc/list/?limit=20&branch=main`,
    ]);
    expect(media.resolveUrl('hero.png')).toBe(
      'https://assets.tina.io/abc/hero.png'
    );
  });

  it('reads the branch from store.branch.current at call time', async () => {
    const fetchMock = stubTinaCloud();
    const { store, media } = await bootSignedIn();
    store.setState({ branch: { current: 'feat/x' } });
    await media.list('');
    expect(listUrls(fetchMock)).toEqual([
      `${TINACLOUD_ASSETS_URL}/v2/abc/list/?limit=20&branch=feat%2Fx`,
    ]);
    expect(media.resolveUrl('hero.png')).toBe(
      'https://assets.tina.io/abc/__staging/feat/x/__file/hero.png'
    );
  });

  it('serves the default branch from staging when it is not the media branch', async () => {
    stubTinaCloud({ defaultBranch: 'main', mediaBranch: 'tina-media' });
    const { media } = await bootSignedIn();
    await media.list('');
    expect(media.resolveUrl('hero.png')).toBe(
      'https://assets.tina.io/abc/__staging/main/__file/hero.png'
    );
  });

  it('gates the admin until the editor signs in to TinaCloud', async () => {
    stubTinaCloud();
    const user = userEvent.setup();
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {});
    window.location.hash = '#/collections';
    const renderAdmin = () =>
      render(
        <TinaAdmin
          config={asResolvedConfig({
            plugins: [tinaCloud({ clientId: 'abc' })],
            schema: {
              collections: [
                {
                  name: 'post',
                  label: 'Posts',
                  path: 'content/posts',
                  format: 'mdx',
                  fields: [],
                },
              ],
            },
          })}
          queryClient={
            new QueryClient({ defaultOptions: { queries: { retry: false } } })
          }
        />
      );

    const gated = renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Sign in' }));
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());
    gated.unmount();

    const pending = JSON.parse(
      sessionStorage.getItem('tinacms-tinacloud-pkce') ?? '{}'
    );
    returnFromTinaCloud(`code=the-code&state=${pending.state}`, pending);
    renderAdmin();
    await user.click(await screen.findByRole('button', { name: 'Account' }));
    expect(
      await screen.findByRole('menu', { name: 'Account' })
    ).toHaveTextContent('Ada Lovelace');
    expect(screen.getByRole('list', { name: 'Collections' })).toBeVisible();
  });
});

describe('tinaCloud() on the server', () => {
  const editorialPlugin = definePlugin({
    name: 'editorial',
    server: async () => ({
      default: defineServerPlugin({ publish: async () => 'queued' }),
    }),
  });

  const handler = createRpcHandler({
    plugins: [tinaCloud({ clientId: 'abc' }), editorialPlugin],
  });

  const post = (path: string, token?: string) =>
    handler(
      new Request(`http://tina.local/api/tina${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      })
    );

  it('authenticates RPC requests through TinaCloud', async () => {
    stubTinaCloud();
    expect((await post('/editorial/publish')).status).toBe(401);
    const response = await post('/editorial/publish', 'id-token');
    expect(response.status).toBe(200);
    expect(await response.json()).toBe('queued');
  });

  it('does not route getSession as an operation', async () => {
    stubTinaCloud();
    for (const namespace of ['auth', 'media', 'content']) {
      expect((await post(`/${namespace}/getSession`, 'id-token')).status).toBe(
        404
      );
    }
  });
});
