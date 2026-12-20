import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SliceState } from '../../../core/plugin';
import {
  TINACLOUD_TOKEN_URL as TOKEN_URL,
  grantOf,
  jwtExpiringIn,
  loginTokens,
  returnFromTinaCloud,
  tinaCloudIdentity,
  tinaCloudUser,
} from '../../../test/tinacloud-login';
import { TINACLOUD_IDENTITY_URL } from '../client';
import { createTinaCloudAuth } from './tinacloud-auth.client';

const CURRENT_USER_URL = `${TINACLOUD_IDENTITY_URL}/v2/apps/abc/currentUser`;

const PROJECT_URL = `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const stubFetch = (
  respond: (url: string, init?: RequestInit) => Response | Promise<Response>
) => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) =>
    respond(url, init)
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

/**
 * `/oauth/token` answers the first code exchange and later refreshes, so the
 * grant decides: `exchange` answers the code and `refresh` answers a refresh.
 */
const stubTinaCloud = ({
  exchange = loginTokens(),
  refresh,
  identity = {},
  respond,
}: {
  exchange?: object;
  refresh?: (init?: RequestInit) => Response | Promise<Response>;
  identity?: { user?: object; role?: string };
  respond?: (url: string) => Response | Promise<Response> | undefined;
} = {}) =>
  stubFetch(
    (url, init) =>
      respond?.(url) ??
      (url === TOKEN_URL && grantOf(init) === 'refresh_token' && refresh
        ? refresh(init)
        : tinaCloudIdentity(url, { ...identity, tokens: exchange }, init))
  );

const boot = () => {
  const auth = createTinaCloudAuth({ clientId: 'abc' });
  const state: SliceState = {};
  const slice = auth.slice((partial) => {
    Object.assign(
      state,
      typeof partial === 'function' ? partial(state) : partial
    );
  });
  Object.assign(state, slice);
  return { slice, state, tinaCloudToken: slice.getToken };
};

/** Signs in as production does: the page returns from TinaCloud with a code, then boots. */
const signIn = async (settled = 'signed-in') => {
  returnFromTinaCloud();
  const booted = boot();
  await vi.waitFor(() => expect(booted.state.status).toBe(settled));
  return booted;
};

beforeEach(() => {
  stubTinaCloud();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('TinaCloud auth slice', () => {
  it('starts signed out with no token', async () => {
    const { state, tinaCloudToken } = boot();
    expect(state).toMatchObject({ status: 'signed-out', user: null });
    expect(await tinaCloudToken()).toBeUndefined();
  });

  it('signs in and keeps the token in memory', async () => {
    const fetchMock = stubTinaCloud();
    const { state, tinaCloudToken } = await signIn();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      TOKEN_URL,
      CURRENT_USER_URL,
      PROJECT_URL,
    ]);
    expect(
      new Headers(fetchMock.mock.calls[1][1]?.headers).get('Authorization')
    ).toBe('Bearer id-token');
    expect(state).toMatchObject({
      status: 'signed-in',
      user: { id: 'ada', name: 'Ada Lovelace', email: 'ada@example.com' },
      roles: ['admin'],
    });
    expect(JSON.stringify(state)).not.toContain('id-token');
    expect(localStorage.length).toBe(0);
    expect(await tinaCloudToken()).toBe('id-token');
  });

  it('rejects tokens in an unknown format', async () => {
    stubTinaCloud({ exchange: { access_token: 42 } });
    const { state } = await signIn('signed-out');
    expect(state).toMatchObject({
      status: 'signed-out',
      error: { code: 'invalid-response' },
    });
  });

  it('rejects an access token that is not a JWT', async () => {
    stubTinaCloud({ exchange: { ...loginTokens(), access_token: 'opaque' } });
    const { state } = await signIn('signed-out');
    expect(state).toMatchObject({
      status: 'signed-out',
      error: { code: 'invalid-response' },
    });
  });

  it.each([
    ['unauthenticated', () => json({ message: 'nope' }, 401)],
    ['no-access', () => json({ message: 'no access' }, 403)],
    ['network', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['network', () => json({}, 503)],
    ['invalid-response', () => json({ fullName: 'No Id' })],
    ['invalid-response', () => new Response('<html>')],
  ])('maps a failed user lookup to %s', async (code, lookup) => {
    stubTinaCloud({
      respond: (url) => (url === CURRENT_USER_URL ? lookup() : undefined),
    });
    const { state, tinaCloudToken } = await signIn('signed-out');
    expect(state).toMatchObject({ status: 'signed-out', error: { code } });
    expect(await tinaCloudToken()).toBeUndefined();
  });

  it.each([
    ['owner', 'admin'],
    ['Admin', 'admin'],
    ['', 'admin'],
    ['editor', 'editor'],
    ['user', 'editor'],
  ])('gives the project role "%s" the %s role', async (role, expected) => {
    stubTinaCloud({ identity: { role } });
    const { state } = await signIn();
    expect(state).toMatchObject({ status: 'signed-in', roles: [expected] });
  });

  it('signs in a user whose name and email TinaCloud sends empty', async () => {
    const user = { ...tinaCloudUser, fullName: '', email: '' };
    stubTinaCloud({ identity: { user } });
    const { state } = await signIn();
    expect(state).toMatchObject({
      status: 'signed-in',
      user: { id: 'ada', name: undefined, email: undefined },
    });
  });

  it('fails a project lookup TinaCloud refuses, with no token kept', async () => {
    stubTinaCloud({
      respond: (url) => (url === PROJECT_URL ? json({}, 403) : undefined),
    });
    const { state, tinaCloudToken } = await signIn('signed-out');
    expect(state).toMatchObject({
      status: 'signed-out',
      error: { code: 'no-access' },
    });
    expect(await tinaCloudToken()).toBeUndefined();
  });

  it('sets forbidden, with no token, for an account that is not verified', async () => {
    const fetchMock = stubTinaCloud({
      identity: { user: { ...tinaCloudUser, verified: false } },
    });
    const { state, tinaCloudToken } = await signIn('forbidden');
    expect(state).toMatchObject({ status: 'forbidden', user: { id: 'ada' } });
    expect(await tinaCloudToken()).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalledWith(PROJECT_URL, expect.anything());
  });

  it('refreshes the token once when it expires within two minutes', async () => {
    const fetchMock = stubTinaCloud({
      exchange: loginTokens(60),
      refresh: () =>
        json({ access_token: jwtExpiringIn(3600), id_token: 'id-token-2' }),
    });
    const { tinaCloudToken } = await signIn();

    expect(await Promise.all([tinaCloudToken(), tinaCloudToken()])).toEqual([
      'id-token-2',
      'id-token-2',
    ]);
    const refreshes = fetchMock.mock.calls.filter(
      ([url, init]) => url === TOKEN_URL && grantOf(init) === 'refresh_token'
    );
    expect(refreshes).toHaveLength(1);
    expect(
      Object.fromEntries(new URLSearchParams(String(refreshes[0][1]?.body)))
    ).toEqual({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-token',
      client_id: 'abc',
    });
    expect(await tinaCloudToken()).toBe('id-token-2');
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) => url === TOKEN_URL && grantOf(init) === 'refresh_token'
      )
    ).toHaveLength(1);
  });

  it('does not refresh a token that is far from expiry', async () => {
    const fetchMock = stubTinaCloud();
    const { tinaCloudToken } = await signIn();
    expect(await tinaCloudToken()).toBe('id-token');
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) => url === TOKEN_URL && grantOf(init) === 'refresh_token'
      )
    ).toHaveLength(0);
  });

  it('signs out with expired when TinaCloud refuses the refresh', async () => {
    stubTinaCloud({
      exchange: loginTokens(60),
      refresh: () => json({ error: 'invalid_grant' }, 400),
    });
    const { state, tinaCloudToken } = await signIn();
    await expect(tinaCloudToken()).rejects.toMatchObject({ code: 'expired' });
    expect(state).toMatchObject({ status: 'signed-out', user: null });
    expect(await tinaCloudToken()).toBeUndefined();
  });

  it('keeps the session when the refresh cannot reach TinaCloud', async () => {
    let online = false;
    stubTinaCloud({
      exchange: loginTokens(60),
      refresh: () => {
        if (!online) return Promise.reject(new TypeError('Failed to fetch'));
        return json({
          access_token: jwtExpiringIn(3600),
          id_token: 'id-token-2',
        });
      },
    });
    const { state, tinaCloudToken } = await signIn();
    await expect(tinaCloudToken()).rejects.toMatchObject({ code: 'network' });
    expect(state.status).toBe('signed-in');
    online = true;
    expect(await tinaCloudToken()).toBe('id-token-2');
  });

  it('rejects refreshed tokens in an unknown format', async () => {
    stubTinaCloud({
      exchange: loginTokens(60),
      refresh: () => json({ id_token: 'x' }),
    });
    const { tinaCloudToken } = await signIn();
    await expect(tinaCloudToken()).rejects.toMatchObject({
      code: 'invalid-response',
    });
  });

  it('falls back to the access token and keeps the refresh token when a refresh leaves them out', async () => {
    const accessToken = jwtExpiringIn(60, 'second');
    const fetchMock = stubTinaCloud({
      exchange: loginTokens(60),
      refresh: () => json({ access_token: accessToken }),
    });
    const { tinaCloudToken } = await signIn();
    expect(await tinaCloudToken()).toBe(accessToken);
    await tinaCloudToken();
    const refreshes = fetchMock.mock.calls.filter(
      ([url, init]) => url === TOKEN_URL && grantOf(init) === 'refresh_token'
    );
    expect(
      new URLSearchParams(String(refreshes[1][1]?.body)).get('refresh_token')
    ).toBe('refresh-token');
  });

  it('keeps the session when TinaCloud rate-limits the refresh', async () => {
    stubTinaCloud({
      exchange: loginTokens(60),
      refresh: () => json({}, 429),
    });
    const { state, tinaCloudToken } = await signIn();
    await expect(tinaCloudToken()).rejects.toMatchObject({ code: 'network' });
    expect(state.status).toBe('signed-in');
  });

  it('stays signed out when logout runs during a pending sign-in', async () => {
    let finishLookup = (_response: Response) => {};
    stubTinaCloud({
      respond: (url) =>
        url === CURRENT_USER_URL
          ? new Promise<Response>((resolve) => {
              finishLookup = resolve;
            })
          : undefined,
    });
    returnFromTinaCloud();
    const { slice, state, tinaCloudToken } = boot();
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(CURRENT_USER_URL, expect.anything())
    );
    await slice.logout();
    finishLookup(json(tinaCloudUser));
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(PROJECT_URL, expect.anything())
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(state.status).toBe('signed-out');
    expect(await tinaCloudToken()).toBeUndefined();
  });

  it('drops a refresh that lands after logout', async () => {
    let finishRefresh = (_response: Response) => {};
    stubTinaCloud({
      exchange: loginTokens(60),
      refresh: () =>
        new Promise<Response>((resolve) => {
          finishRefresh = resolve;
        }),
    });
    const { slice, tinaCloudToken } = await signIn();
    const pending = tinaCloudToken();
    await vi.waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        TOKEN_URL,
        expect.objectContaining({
          body: expect.stringContaining('grant_type=refresh_token'),
        })
      )
    );
    await slice.logout();
    finishRefresh(
      json({ access_token: jwtExpiringIn(3600), id_token: 'late' })
    );
    expect(await pending).toBeUndefined();
    expect(await tinaCloudToken()).toBeUndefined();
  });

  it('forgets the token on logout', async () => {
    const { slice, state, tinaCloudToken } = await signIn();
    await slice.logout();
    expect(state).toMatchObject({ status: 'signed-out', user: null });
    expect(await tinaCloudToken()).toBeUndefined();
  });
});

describe('TinaCloud redirect sign-in', () => {
  const PKCE_KEY = 'tinacms-tinacloud-pkce';

  const currentPath = () =>
    `${window.location.pathname}${window.location.search}${window.location.hash}`;

  it('redirects to the TinaCloud sign-in with no popup and no auth config request', async () => {
    const fetchMock = stubTinaCloud();
    const open = vi.spyOn(window, 'open');
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {});
    window.history.replaceState(null, '', '/admin/?site=1#/collections/posts');

    void boot().slice.login();
    await vi.waitFor(() => expect(assign).toHaveBeenCalled());

    expect(open).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    const target = new URL(String(assign.mock.calls[0][0]));
    expect(target.origin + target.pathname).toBe(
      `${TINACLOUD_IDENTITY_URL}/v2/auth/tinacms`
    );
    const pending = JSON.parse(sessionStorage.getItem(PKCE_KEY) ?? '{}');
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(pending.verifier)
    );
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(Object.fromEntries(target.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'abc',
      redirect_uri: `${window.location.origin}/admin/`,
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state: pending.state,
    });
    expect(pending).toMatchObject({
      clientId: 'abc',
      search: '?site=1',
      hash: '#/collections/posts',
    });
  });

  it('signs in with the code TinaCloud returns, keeping no token in storage', async () => {
    const accessToken = jwtExpiringIn(3600);
    const fetchMock = stubTinaCloud({
      exchange: { access_token: accessToken, refresh_token: 'refresh' },
    });
    returnFromTinaCloud('code=the-code&state=the-state');

    const { state, tinaCloudToken } = boot();

    expect(state.status).toBe('loading');
    expect(currentPath()).toBe('/admin/?site=1#/collections/posts');
    await vi.waitFor(() => expect(state.status).toBe('signed-in'));
    const exchange = fetchMock.mock.calls.find(([url]) => url === TOKEN_URL);
    expect(
      Object.fromEntries(new URLSearchParams(String(exchange?.[1]?.body)))
    ).toEqual({
      grant_type: 'authorization_code',
      code: 'the-code',
      code_verifier: 'the-verifier',
      redirect_uri: `${window.location.origin}/admin/`,
      client_id: 'abc',
    });
    expect(state).toMatchObject({ user: { id: 'ada' }, roles: ['admin'] });
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(await tinaCloudToken()).toBe(accessToken);
  });

  it('shares one code exchange when StrictMode boots the admin twice', async () => {
    const fetchMock = stubTinaCloud();
    returnFromTinaCloud('code=the-code&state=the-state');

    const discarded = boot();
    const { state } = boot();

    expect(state.status).toBe('loading');
    await vi.waitFor(() => expect(state.status).toBe('signed-in'));
    expect(discarded.state.status).toBe('signed-in');
    expect(
      fetchMock.mock.calls.filter(([url]) => url === TOKEN_URL)
    ).toHaveLength(1);
    expect(sessionStorage.length).toBe(0);
  });

  it.each([
    ['a state this tab did not send', 'code=the-code&state=forged'],
    ['an error', 'error=access_denied&state=the-state'],
  ])('shows why when the sign-in returns with %s', async (_case, query) => {
    const fetchMock = stubTinaCloud();
    returnFromTinaCloud(query);

    const { state } = boot();

    await vi.waitFor(() =>
      expect(state).toMatchObject({
        status: 'signed-out',
        error: { code: 'unauthenticated' },
      })
    );
    expect(currentPath()).toBe('/admin/?site=1#/collections/posts');
    expect(fetchMock).not.toHaveBeenCalledWith(TOKEN_URL, expect.anything());
  });

  it('shows why when TinaCloud refuses the code', async () => {
    stubTinaCloud({
      respond: (url) => (url === TOKEN_URL ? json({}, 401) : undefined),
    });
    returnFromTinaCloud('code=the-code&state=the-state');

    const { state, tinaCloudToken } = boot();

    await vi.waitFor(() =>
      expect(state).toMatchObject({
        status: 'signed-out',
        error: { code: 'unauthenticated' },
      })
    );
    expect(await tinaCloudToken()).toBeUndefined();
  });

  it('leaves a code that this tab did not ask for alone', () => {
    returnFromTinaCloud('code=site-code&state=x', null);
    const { state } = boot();
    expect(state.status).toBe('signed-out');
    expect(window.location.search).toBe('?code=site-code&state=x');
  });
});
