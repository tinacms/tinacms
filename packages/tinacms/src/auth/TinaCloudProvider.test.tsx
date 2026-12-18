import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { TinaCMS } from '@tinacms/toolkit';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TinaCloudAuthProvider } from '../internalClient';
import {
  FetchFailedError,
  TokenRefreshUnavailableError,
} from '../internalClient/authProvider';
import { SessionCheckUnavailableError } from '../toolkit/core';
import { AUTH_REDIRECTING, PKCE_STORAGE_KEY } from './authenticate';
import { TinaCloudProvider } from './TinaCloudProvider';

vi.mock('../lib/posthog/posthogProvider', () => ({ captureEvent: vi.fn() }));
vi.mock('./tina-login.png', () => ({ default: '' }));

type ProviderProps = React.ComponentProps<typeof TinaCloudProvider>;
const schema: ProviderProps['schema'] = { collections: [] };
const staticMedia: ProviderProps['staticMedia'] = {};

const unavailable = () =>
  new TokenRefreshUnavailableError(new Error('Status: 503'));

const renderWithBootFailure = (bootError: Error) =>
  renderProvider({
    isAuthenticated: vi
      .fn()
      .mockRejectedValueOnce(bootError)
      .mockResolvedValue(true),
  });

const renderProvider = (overrides: Record<string, unknown> = {}) => {
  const authProvider = {
    getLoginStrategy: () => 'Redirect',
    getLoginScreen: () => null,
    getSessionProvider:
      () =>
      ({ children }: { children: React.ReactNode }) => <>{children}</>,
    isAuthenticated: vi.fn().mockResolvedValue(true),
    isAuthorized: vi.fn().mockResolvedValue(true),
    getUser: vi.fn().mockResolvedValue({ id: 'user-1' }),
    getToken: vi.fn().mockResolvedValue({ access_token: null }),
    logout: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  const client = {
    authProvider,
    isLocalMode: false,
    schema: { config: { config: {} } },
    setBranch: vi.fn(),
  };
  const cms = new TinaCMS({ enabled: false });
  cms.registerApi('tina', client);

  render(
    <TinaCloudProvider
      cms={cms}
      schema={schema}
      staticMedia={staticMedia}
      clientId='client-id'
      tinaGraphQLVersion=''
    >
      <p>editor content</p>
    </TinaCloudProvider>
  );
  return authProvider;
};

describe('TinaCloudProvider boot error modal', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('re-runs the session check without logging out on Retry after a transient failure', async () => {
    const authProvider = renderWithBootFailure(unavailable());

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('editor content')).toBeTruthy();
    expect(authProvider.isAuthenticated).toHaveBeenCalledTimes(2);
    expect(authProvider.logout).not.toHaveBeenCalled();
  });

  it('logs out on Sign in again after a transient failure', async () => {
    const authProvider = renderWithBootFailure(unavailable());

    fireEvent.click(
      await screen.findByRole('button', { name: 'Sign in again' })
    );

    await waitFor(() => expect(authProvider.logout).toHaveBeenCalledTimes(1));
  });

  it('shows the Log in modal when the session check passes but no user comes back', async () => {
    renderProvider({ getUser: vi.fn().mockResolvedValue(null) });

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(screen.queryByText('Connection Error:')).toBeNull();
    expect(screen.queryByText('editor content')).toBeNull();
  });

  it('shows Connection Error with Retry when the session check cannot reach TinaCloud', async () => {
    renderWithBootFailure(
      new FetchFailedError(new TypeError('Failed to fetch'))
    );

    expect(await screen.findByText('Connection Error:')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in again' })).toBeTruthy();
  });

  it('shows Connection Error with Retry when any provider reports the session check unavailable', async () => {
    const authProvider = renderWithBootFailure(
      new SessionCheckUnavailableError()
    );

    expect(await screen.findByText('Connection Error:')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByText('editor content')).toBeTruthy();
    expect(authProvider.logout).not.toHaveBeenCalled();
  });

  it('shows Connection Error when getUser reports the session check unavailable', async () => {
    renderProvider({
      getUser: vi.fn().mockRejectedValue(new SessionCheckUnavailableError()),
    });

    expect(await screen.findByText('Connection Error:')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
  });

  it('shows Unexpected Error for a TypeError that is not a fetch failure', async () => {
    renderWithBootFailure(new TypeError('x is undefined'));

    expect(await screen.findByText('Unexpected Error:')).toBeTruthy();
    expect(screen.queryByText('Connection Error:')).toBeNull();
  });

  it('keeps the single logout Retry for other errors', async () => {
    const authProvider = renderWithBootFailure(new Error('boom'));

    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(screen.queryByRole('button', { name: 'Sign in again' })).toBeNull();
    fireEvent.click(retry);

    await waitFor(() => expect(authProvider.logout).toHaveBeenCalledTimes(1));
  });
});

const makeCms = (authenticate: () => Promise<unknown>, onLogin = vi.fn()) => {
  const cms = new TinaCMS({ enabled: true, sidebar: false });
  const events: string[] = [];
  cms.events.subscribe('cms:login', () => events.push('cms:login'));
  const authProvider = {
    getLoginStrategy: () => 'Redirect',
    getLoginScreen: () => null,
    getSessionProvider:
      () =>
      ({ children }: any) => <>{children}</>,
    isAuthenticated: vi.fn().mockResolvedValue(false),
    authenticate: vi.fn(authenticate),
    getToken: vi.fn().mockResolvedValue(null),
  };
  const client = {
    authProvider,
    isLocalMode: false,
    schema: { config: { config: {} } },
    onLogin,
    setBranch: vi.fn(),
  };
  cms.registerApi('tina', client as any);
  return { cms, events, authProvider, onLogin };
};

const renderWithCms = (cms: TinaCMS) =>
  render(
    <TinaCloudProvider
      cms={cms}
      schema={{ config: {} } as any}
      staticMedia={{} as any}
    >
      <div>children</div>
    </TinaCloudProvider>
  );

const loginButton = () =>
  document.querySelector('[data-test="log-in"]') as HTMLButtonElement | null;

const logIn = async () => {
  await screen.findByRole('button', { name: 'Log in' });
  await act(async () => {
    fireEvent.click(loginButton()!);
  });
};

describe('TinaCloudProvider login modal', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('keeps the modal open and busy while a redirect login is leaving the page', async () => {
    const { cms, events, authProvider, onLogin } = makeCms(
      async () => AUTH_REDIRECTING
    );
    renderWithCms(cms);

    await logIn();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });

    expect(loginButton()!.disabled).toBe(true);
    expect(onLogin).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(authProvider.isAuthenticated).toHaveBeenCalledTimes(1);
  });

  it('makes Log in usable again when the page is restored from bfcache', async () => {
    const { cms, onLogin } = makeCms(async () => AUTH_REDIRECTING);
    renderWithCms(cms);
    await logIn();

    await act(async () => {
      const e = new Event('pageshow') as PageTransitionEvent;
      Object.defineProperty(e, 'persisted', { value: true });
      window.dispatchEvent(e);
    });

    expect(loginButton()!.disabled).toBe(false);
    expect(onLogin).not.toHaveBeenCalled();
  });

  it('ignores a pageshow that is not from the bfcache', async () => {
    const { cms } = makeCms(async () => AUTH_REDIRECTING);
    renderWithCms(cms);
    await logIn();

    await act(async () => {
      const e = new Event('pageshow') as PageTransitionEvent;
      Object.defineProperty(e, 'persisted', { value: false });
      window.dispatchEvent(e);
    });

    expect(loginButton()!.disabled).toBe(true);
  });

  it('makes Log in usable again when the redirect never leaves the page', async () => {
    const { cms, events, onLogin } = makeCms(async () => AUTH_REDIRECTING);
    renderWithCms(cms);
    await screen.findByRole('button', { name: 'Log in' });
    vi.useFakeTimers();
    try {
      await act(async () => {
        fireEvent.click(loginButton()!);
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(14_000);
      });
      expect(loginButton()!.disabled).toBe(true);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      expect(loginButton()!.disabled).toBe(false);
      expect(onLogin).not.toHaveBeenCalled();
      expect(events).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('runs onLogin and closes the modal when authenticate returns a token', async () => {
    const token = { access_token: 'a', id_token: 'i', refresh_token: 'r' };
    const { cms, events, onLogin } = makeCms(async () => token);
    renderWithCms(cms);
    await logIn();

    expect(onLogin).toHaveBeenCalledWith({ token });
    expect(events).toEqual(['cms:login']);
    expect(loginButton()).toBeNull();
  });

  it('still logs in when authenticate returns nothing (custom provider)', async () => {
    const { cms, events, onLogin } = makeCms(async () => undefined);
    renderWithCms(cms);
    await logIn();

    expect(onLogin).toHaveBeenCalledWith({ token: undefined });
    expect(events).toEqual(['cms:login']);
  });

  it('shows the error modal when authenticate throws', async () => {
    const { cms, onLogin } = makeCms(async () => {
      throw new Error('config fetch failed');
    });
    renderWithCms(cms);
    await logIn();

    expect(await screen.findByText(/config fetch failed/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy();
    expect(onLogin).not.toHaveBeenCalled();
  });

  it('runs the client onLogin with the exchanged token after a redirect login', async () => {
    const { cms, onLogin } = makeCms(async () => undefined);
    const client = cms.api.tina;
    client.authProvider = new TinaCloudAuthProvider({
      clientId: 'client-id',
      identityApiUrl: 'https://api.example.com',
      frontendUrl: 'https://app.example.com',
    });
    localStorage.setItem(
      PKCE_STORAGE_KEY,
      JSON.stringify({
        code_verifier: 'verifier',
        state: 'the-state',
        client_id: 'client-id',
        identity_api_url: 'https://api.example.com',
      })
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: 'a', refresh_token: 'r' }),
      })
    );
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    window.history.pushState({}, '', '/?code=the-code&state=the-state');

    renderWithCms(cms);

    await vi.waitFor(() =>
      expect(onLogin).toHaveBeenCalledWith({
        token: { access_token: 'a', refresh_token: 'r' },
      })
    );
  });
});

describe('TinaCloudProvider silent sign-in', () => {
  const makeTinaCloudCms = (
    overrides: { isAuthenticated?: boolean; strategy?: string } = {}
  ) => {
    const { cms, authProvider: mock } = makeCms(async () => undefined);
    const provider = new TinaCloudAuthProvider({
      clientId: 'client-id',
      identityApiUrl: 'https://api.example.com',
      frontendUrl: 'https://app.example.com',
    });
    vi.spyOn(provider, 'isAuthenticated').mockResolvedValue(
      overrides.isAuthenticated ?? false
    );
    if (overrides.strategy) {
      vi.spyOn(provider, 'getLoginStrategy').mockReturnValue(
        overrides.strategy as any
      );
    }
    cms.api.tina.authProvider = provider;
    return { cms, provider, mock };
  };

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    sessionStorage.clear();
    localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  it('tries one silent sign-in before showing the modal', async () => {
    const { cms, provider } = makeTinaCloudCms();
    const silent = vi
      .spyOn(provider, 'authenticateSilently')
      .mockResolvedValue(AUTH_REDIRECTING);
    renderWithCms(cms);

    await waitFor(() => expect(silent).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    expect(loginButton()).toBeNull();
  });

  it('shows the modal when the silent navigation is abandoned', async () => {
    const { cms, provider } = makeTinaCloudCms();
    vi.spyOn(provider, 'authenticateSilently').mockResolvedValue(
      AUTH_REDIRECTING
    );
    renderWithCms(cms);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });

    await act(async () => {
      const e = new Event('pageshow') as PageTransitionEvent;
      Object.defineProperty(e, 'persisted', { value: true });
      window.dispatchEvent(e);
    });

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
  });

  it('a second load in the same tab does not redirect again', async () => {
    const first = makeTinaCloudCms();
    const firstSilent = vi.spyOn(first.provider, 'authenticateSilently');
    const view = renderWithCms(first.cms);
    await waitFor(() => expect(firstSilent).toHaveBeenCalledTimes(1));
    expect(await firstSilent.mock.results[0].value).toBe(AUTH_REDIRECTING);
    view.unmount();

    const second = makeTinaCloudCms();
    const secondSilent = vi.spyOn(second.provider, 'authenticateSilently');
    renderWithCms(second.cms);

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(await secondSilent.mock.results[0].value).toBeNull();
  });

  it('reopening after a logout does not redirect', async () => {
    const first = makeTinaCloudCms();
    await first.provider.logout();
    sessionStorage.clear();
    const silent = vi.spyOn(first.provider, 'authenticateSilently');
    renderWithCms(first.cms);

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(await silent.mock.results[0].value).toBeNull();
  });

  it('shows the plain modal when the page returns with login_required', async () => {
    const { cms, provider } = makeTinaCloudCms();
    const silent = vi.spyOn(provider, 'authenticateSilently');
    localStorage.setItem(
      PKCE_STORAGE_KEY,
      JSON.stringify({ state: 's', client_id: 'client-id' })
    );
    window.history.pushState({}, '', '/?error=login_required&state=s');
    renderWithCms(cms);

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(screen.queryByText(/could not log you in/i)).toBeNull();
    expect(window.location.search).toBe('');
    expect(localStorage.getItem(PKCE_STORAGE_KEY)).toBeNull();
    // the URL result and the tab marker both hold the attempt back
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    for (const r of silent.mock.results) expect(await r.value).toBeNull();
  });

  it("keeps today's message for any other error", async () => {
    const { cms } = makeTinaCloudCms();
    window.history.pushState({}, '', '/?error=access_denied&state=s');
    renderWithCms(cms);

    expect(await screen.findByText(/could not log you in/i)).toBeTruthy();
  });

  it('does not try a silent sign-in for a session that expired mid-edit', async () => {
    const { cms, provider } = makeTinaCloudCms({ isAuthenticated: true });
    vi.spyOn(provider, 'isAuthorized').mockResolvedValue(true);
    vi.spyOn(provider, 'getUser').mockResolvedValue({ id: 'u' } as any);
    const silent = vi.spyOn(provider, 'authenticateSilently');
    renderWithCms(cms);
    await screen.findByText('children');

    vi.spyOn(provider, 'isAuthenticated').mockResolvedValue(false);
    await act(async () => {
      cms.events.dispatch({ type: 'cms:session-expired' });
    });

    expect(await screen.findByText(/session has ended/i)).toBeTruthy();
    expect(silent).not.toHaveBeenCalled();
  });

  it('leaves a non-Redirect strategy alone', async () => {
    const { cms, provider } = makeTinaCloudCms({
      strategy: 'UsernamePassword',
    });
    const silent = vi.spyOn(provider, 'authenticateSilently');
    renderWithCms(cms);

    await screen.findByText(/Username/);
    expect(silent).not.toHaveBeenCalled();
  });

  it('leaves local mode and custom providers alone', async () => {
    const local = makeCms(async () => undefined);
    local.cms.api.tina.isLocalMode = true;
    renderWithCms(local.cms);
    await screen.findByRole('button', { name: 'Enter Edit Mode' });
    cleanup();

    const custom = makeCms(async () => undefined);
    (custom.authProvider as any).authenticateSilently = vi.fn();
    renderWithCms(custom.cms);
    await screen.findByRole('button', { name: 'Log in' });
    expect(
      (custom.authProvider as any).authenticateSilently
    ).not.toHaveBeenCalled();
  });

  it('shows the modal when the silent attempt throws', async () => {
    const { cms, provider } = makeTinaCloudCms();
    vi.spyOn(provider, 'authenticateSilently').mockRejectedValue(
      new Error('boom')
    );
    renderWithCms(cms);

    expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy();
  });
});
