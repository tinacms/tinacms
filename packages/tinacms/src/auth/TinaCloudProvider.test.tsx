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
import { NO_PROJECT_ACCESS_MESSAGE } from './useTinaAuthRedirect';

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

describe('TinaCloudProvider account selection', () => {
  const withTinaCloudAuth = (cms: TinaCMS) => {
    const provider = new TinaCloudAuthProvider({
      clientId: 'client-id',
      identityApiUrl: 'https://api.example.com',
      frontendUrl: 'https://app.example.com',
    });
    const selectAccount = vi
      .spyOn(provider, 'selectAccount')
      .mockResolvedValue(AUTH_REDIRECTING);
    cms.api.tina.authProvider = provider;
    return { provider, selectAccount };
  };

  const pointAtSelfHostedBackend = (cms: TinaCMS) => {
    cms.api.tina.schema = {
      config: { config: { contentApiUrlOverride: '/api/tina/gql' } },
    } as typeof cms.api.tina.schema;
  };

  const differentAccount = () =>
    document.querySelector(
      '[data-test="use-a-different-account"]'
    ) as HTMLButtonElement | null;

  const isPrimary = (button: HTMLButtonElement | null) =>
    !!button?.classList.contains('bg-tina-orange-dark');

  const buttonOrder = () =>
    [...document.querySelectorAll('button[data-test]')].map((b) =>
      b.getAttribute('data-test')
    );

  const returnWithoutAccess = () => {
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
        ok: false,
        status: 403,
        json: async () => ({ message: 'no access' }),
      })
    );
    window.history.pushState({}, '', '/?code=the-code&state=the-state');
  };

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

  it('offers a different account in the TinaCloud login modal', async () => {
    const { cms } = makeCms(async () => undefined);
    const { selectAccount } = withTinaCloudAuth(cms);
    renderWithCms(cms);

    await screen.findByRole('button', { name: 'Log in' });
    expect(
      screen.getByRole('button', { name: 'Use a different account' })
    ).toBeTruthy();
    expect(buttonOrder()).toEqual(['use-a-different-account', 'log-in']);
    expect(isPrimary(loginButton())).toBe(true);
    expect(isPrimary(differentAccount())).toBe(false);
    await act(async () => {
      fireEvent.click(differentAccount()!);
    });

    expect(selectAccount).toHaveBeenCalledTimes(1);
    expect(selectAccount).toHaveBeenCalledWith();
    expect(differentAccount()!.disabled).toBe(true);
  });

  it('does not offer a different account for a custom auth provider', async () => {
    const { cms } = makeCms(async () => undefined);
    renderWithCms(cms);

    await screen.findByRole('button', { name: 'Log in' });
    expect(differentAccount()).toBeNull();
  });

  it('does not offer a different account when TinaCloud is not the backend', async () => {
    const { cms } = makeCms(async () => undefined);
    withTinaCloudAuth(cms);
    pointAtSelfHostedBackend(cms);
    renderWithCms(cms);

    await screen.findByRole('button', { name: 'Enter Edit Mode' });
    expect(differentAccount()).toBeNull();
  });

  it('does not offer a different account for username and password login', async () => {
    const { cms } = makeCms(async () => undefined);
    const { provider } = withTinaCloudAuth(cms);
    vi.spyOn(provider, 'getLoginStrategy').mockReturnValue('UsernamePassword');
    renderWithCms(cms);

    await screen.findByRole('button', { name: 'Login' });
    expect(differentAccount()).toBeNull();
  });

  it('leads with a different account alongside the no-access message', async () => {
    const { cms } = makeCms(async () => undefined);
    const { selectAccount } = withTinaCloudAuth(cms);
    returnWithoutAccess();

    renderWithCms(cms);

    expect(await screen.findByText(NO_PROJECT_ACCESS_MESSAGE)).toBeTruthy();
    await waitFor(() => expect(differentAccount()!.disabled).toBe(false));
    expect(selectAccount).not.toHaveBeenCalled();
    expect(buttonOrder()).toEqual(['log-in', 'use-a-different-account']);
    expect(isPrimary(differentAccount())).toBe(true);
    expect(isPrimary(loginButton())).toBe(false);

    await act(async () => {
      fireEvent.click(differentAccount()!);
    });
    expect(selectAccount).toHaveBeenCalledTimes(1);
    expect(selectAccount).toHaveBeenCalledWith();
  });
});
