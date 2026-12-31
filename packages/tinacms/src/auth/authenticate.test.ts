import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTH_REDIRECTING,
  AUTH_TOKEN_KEY,
  authenticate,
  claimSilentAttempt,
  LOGGED_OUT_KEY_PREFIX,
  markLoggedOut,
  PKCE_STORAGE_KEY,
  SILENT_ATTEMPT_KEY_PREFIX,
} from './authenticate';

const CLIENT_ID = 'test-client-id';
const IDENTITY_API_URL = 'https://api.example';

let originalHref: string;
let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  originalHref = window.location.href;
  Object.defineProperty(window, 'location', {
    value: new URL('https://mysite.com/admin'),
    writable: true,
  });
  localStorage.clear();
  sessionStorage.clear();
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window, 'location', {
    value: new URL(originalHref),
    writable: true,
  });
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('authenticate (PKCE redirect)', () => {
  it('stores PKCE data in localStorage', async () => {
    authenticate(CLIENT_ID, IDENTITY_API_URL);

    await vi.waitFor(() => {
      const stored = JSON.parse(localStorage.getItem(PKCE_STORAGE_KEY));
      expect(stored).toBeTruthy();
      expect(stored.client_id).toBe(CLIENT_ID);
      expect(stored.identity_api_url).toBe(IDENTITY_API_URL);
      expect(stored.code_verifier).toHaveLength(128);
      expect(stored.state).toBeTruthy();
    });
  });

  it('redirects to /v2/auth/tinacms', async () => {
    const result = await authenticate(CLIENT_ID, IDENTITY_API_URL);
    expect(result).toBe(AUTH_REDIRECTING);

    const redirectUrl = new URL(window.location.href);
    expect(redirectUrl.origin + redirectUrl.pathname).toBe(
      `${IDENTITY_API_URL}/v2/auth/tinacms`
    );
    expect(redirectUrl.searchParams.get('response_type')).toBe('code');
    expect(redirectUrl.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(redirectUrl.searchParams.get('redirect_uri')).toBe(
      'https://mysite.com/admin'
    );
    expect(redirectUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(redirectUrl.searchParams.get('code_challenge')).toBeTruthy();
    expect(redirectUrl.searchParams.get('state')).toBeTruthy();
  });

  it('makes no fetch call', async () => {
    await authenticate(CLIENT_ID, IDENTITY_API_URL);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('authenticate (silent)', () => {
  it('adds prompt=none to the same redirect', async () => {
    await authenticate(CLIENT_ID, IDENTITY_API_URL, { silent: true });

    const url = new URL(window.location.href);
    expect(url.origin + url.pathname).toBe(
      `${IDENTITY_API_URL}/v2/auth/tinacms`
    );
    expect(url.searchParams.get('prompt')).toBe('none');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://mysite.com/admin'
    );
    expect(url.searchParams.get('state')).toBe(
      JSON.parse(localStorage.getItem(PKCE_STORAGE_KEY)!).state
    );
  });

  it('sends no prompt for a normal log in', async () => {
    await authenticate(CLIENT_ID, IDENTITY_API_URL);
    expect(new URL(window.location.href).searchParams.has('prompt')).toBe(
      false
    );
  });

  it('clears the logout marker on a normal log in but not a silent one', async () => {
    markLoggedOut(CLIENT_ID);
    await authenticate(CLIENT_ID, IDENTITY_API_URL, { silent: true });
    expect(localStorage.getItem(LOGGED_OUT_KEY_PREFIX + CLIENT_ID)).toBe('1');
    await authenticate(CLIENT_ID, IDENTITY_API_URL);
    expect(localStorage.getItem(LOGGED_OUT_KEY_PREFIX + CLIENT_ID)).toBeNull();
  });
});

describe('claimSilentAttempt', () => {
  const setUrl = (href: string) =>
    Object.defineProperty(window, 'location', {
      value: new URL(href),
      writable: true,
    });

  it('allows one attempt per tab and marks it before returning', () => {
    expect(claimSilentAttempt(CLIENT_ID)).toBe(true);
    expect(sessionStorage.getItem(SILENT_ATTEMPT_KEY_PREFIX + CLIENT_ID)).toBe(
      '1'
    );
    expect(claimSilentAttempt(CLIENT_ID)).toBe(false);
  });

  it('keys the marker by client id', () => {
    expect(claimSilentAttempt(CLIENT_ID)).toBe(true);
    expect(claimSilentAttempt('other-client')).toBe(true);
  });

  it('skips after a logout', () => {
    markLoggedOut(CLIENT_ID);
    expect(claimSilentAttempt(CLIENT_ID)).toBe(false);
  });

  it.each(['?code=c&state=s', '?error=login_required&state=s'])(
    'skips when the URL carries a sign-in result (%s)',
    (search) => {
      setUrl(`https://mysite.com/admin${search}`);
      expect(claimSilentAttempt(CLIENT_ID)).toBe(false);
    }
  );

  it('skips inside an iframe', () => {
    vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window);
    expect(claimSilentAttempt(CLIENT_ID)).toBe(false);
  });

  it('skips when storage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
    });
    expect(claimSilentAttempt(CLIENT_ID)).toBe(false);
  });

  it('skips when the marker cannot be written', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
    });
    expect(claimSilentAttempt(CLIENT_ID)).toBe(false);
  });
});

describe('exports', () => {
  it('exports the auth token key', () => {
    expect(AUTH_TOKEN_KEY).toBe('tinacms-auth');
  });

  it('exports the PKCE storage key', () => {
    expect(PKCE_STORAGE_KEY).toBe('tinacms-pkce');
  });
});
