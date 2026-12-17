import { generateCodeChallenge, randomString } from './pkce';

export const AUTH_TOKEN_KEY = 'tinacms-auth';
export const PKCE_STORAGE_KEY = 'tinacms-pkce';

export const SILENT_ATTEMPT_KEY_PREFIX = 'tinacms-silent-signin-';
export const LOGGED_OUT_KEY_PREFIX = 'tinacms-logged-out-';

export const AUTH_REDIRECTING: unique symbol = Symbol.for(
  'tinacms-auth-redirecting'
) as never;

// TinaCMS logout is local only and the TinaCloud session survives it, so
// remember the logout and wait for a click on Log in.
export function markLoggedOut(clientId: string) {
  try {
    localStorage.setItem(LOGGED_OUT_KEY_PREFIX + clientId, '1');
  } catch {
    // no storage: the silent attempt will not run either
  }
}

export function clearLoggedOut(clientId: string) {
  try {
    localStorage.removeItem(LOGGED_OUT_KEY_PREFIX + clientId);
  } catch {}
}

/**
 * Whether a silent sign-in may run now. Marks the tab as attempted before
 * returning true, so the attempt happens once per tab.
 */
export function claimSilentAttempt(clientId: string): boolean {
  try {
    if (window.self !== window.top) return false;
    const search = new URLSearchParams(window.location.search);
    if (search.has('code') || search.has('error')) return false;
    if (localStorage.getItem(LOGGED_OUT_KEY_PREFIX + clientId)) return false;
    const key = SILENT_ATTEMPT_KEY_PREFIX + clientId;
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}

export async function authenticate(
  clientId: string,
  identityApiUrl: string,
  { silent = false }: { silent?: boolean } = {}
): Promise<typeof AUTH_REDIRECTING> {
  if (!silent) clearLoggedOut(clientId);
  const codeVerifier = randomString(128);
  const codeChallenge = await generateCodeChallenge(codeVerifier);
  const state = randomString();

  localStorage.setItem(
    PKCE_STORAGE_KEY,
    JSON.stringify({
      code_verifier: codeVerifier,
      state,
      client_id: clientId,
      identity_api_url: identityApiUrl,
    })
  );

  const redirectUri = window.location.origin + window.location.pathname;

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    state,
    ...(silent ? { prompt: 'none' } : {}),
  });

  window.location.href = `${identityApiUrl}/v2/auth/tinacms?${params.toString()}`;
  return AUTH_REDIRECTING;
}
