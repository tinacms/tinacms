import { randomString, generateCodeChallenge } from './pkce';

export const AUTH_TOKEN_KEY = 'tinacms-auth';
export const PKCE_STORAGE_KEY = 'tinacms-pkce';

export const AUTH_REDIRECTING: unique symbol = Symbol.for(
  'tinacms-auth-redirecting'
) as never;

export async function authenticate(
  clientId: string,
  identityApiUrl: string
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

  window.location.href = `${identityApiUrl}/v2/auth/tinacms?${params.toString()}`;
  return AUTH_REDIRECTING;
}
