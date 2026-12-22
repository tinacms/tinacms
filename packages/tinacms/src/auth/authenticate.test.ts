import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AUTH_REDIRECTING,
  authenticate,
  AUTH_TOKEN_KEY,
  PKCE_STORAGE_KEY,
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
  fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
});

afterEach(() => {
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

  it('sends only the standard parameters by default', async () => {
    await authenticate(CLIENT_ID, IDENTITY_API_URL);

    const redirectUrl = new URL(window.location.href);
    expect([...redirectUrl.searchParams.keys()].sort()).toEqual([
      'client_id',
      'code_challenge',
      'code_challenge_method',
      'redirect_uri',
      'response_type',
      'state',
    ]);
  });

  it('asks for account selection when selectAccount is set', async () => {
    await authenticate(CLIENT_ID, IDENTITY_API_URL, { selectAccount: true });

    const redirectUrl = new URL(window.location.href);
    expect(redirectUrl.origin + redirectUrl.pathname).toBe(
      `${IDENTITY_API_URL}/v2/auth/tinacms`
    );
    expect(redirectUrl.searchParams.get('prompt')).toBe('select_account');
    expect(redirectUrl.searchParams.has('reason')).toBe(false);
    const stored = JSON.parse(localStorage.getItem(PKCE_STORAGE_KEY));
    expect(stored.state).toBe(redirectUrl.searchParams.get('state'));
  });

  it('sends the reason along with account selection', async () => {
    await authenticate(CLIENT_ID, IDENTITY_API_URL, {
      selectAccount: true,
      reason: 'no_access',
    });

    const redirectUrl = new URL(window.location.href);
    expect(redirectUrl.searchParams.get('prompt')).toBe('select_account');
    expect(redirectUrl.searchParams.get('reason')).toBe('no_access');
  });

  it('sends no reason without account selection', async () => {
    await authenticate(CLIENT_ID, IDENTITY_API_URL, { reason: 'no_access' });

    const redirectUrl = new URL(window.location.href);
    expect(redirectUrl.searchParams.has('prompt')).toBe(false);
    expect(redirectUrl.searchParams.has('reason')).toBe(false);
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
