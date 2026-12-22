import { randomString, generateCodeChallenge } from './pkce';

export const AUTH_TOKEN_KEY = 'tinacms-auth';
export const PKCE_STORAGE_KEY = 'tinacms-pkce';

export const AUTH_REDIRECTING: unique symbol = Symbol.for(
  'tinacms-auth-redirecting'
) as never;

export interface AuthenticateOptions {
  /** Let the person choose which TinaCloud account to sign in with. */
  selectAccount?: boolean;
  /** Why account selection was asked for; sent only with selectAccount. */
  reason?: 'no_access';
}

export async function authenticate(
  clientId: string,
  identityApiUrl: string,
  options: AuthenticateOptions = {}
): Promise<typeof AUTH_REDIRECTING> {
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
  });
  if (options.selectAccount) {
    params.set('prompt', 'select_account');
    if (options.reason) {
      params.set('reason', options.reason);
    }
  }

  window.location.href = `${identityApiUrl}/v2/auth/tinacms?${params.toString()}`;
  return AUTH_REDIRECTING;
}

const REDIRECT_TIMEOUT_MS = 15_000;

// Resolves on a bfcache restore (Back), or by timeout because a stopped navigation fires no event.
export function redirectAbandoned() {
  return new Promise<void>((resolve) => {
    const settle = () => {
      clearTimeout(timer);
      window.removeEventListener('pageshow', onPageShow);
      resolve();
    };
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) settle();
    };
    const timer = setTimeout(settle, REDIRECT_TIMEOUT_MS);
    window.addEventListener('pageshow', onPageShow);
  });
}
