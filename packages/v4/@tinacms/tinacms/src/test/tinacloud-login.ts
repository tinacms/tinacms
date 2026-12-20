import { TINACLOUD_IDENTITY_URL } from '../plugins/tinacloud/client';

export const TINACLOUD_TOKEN_URL = `${TINACLOUD_IDENTITY_URL}/oauth/token`;

export const jwtExpiringIn = (seconds: number, subject = 'access') =>
  `header.${btoa(JSON.stringify({ sub: subject, exp: Math.floor(Date.now() / 1000) + seconds }))}.signature`;

/** The body of the `/oauth/token` answer to the code that TinaCloud returns. */
export const loginTokens = (expiresInSeconds = 3600) => ({
  access_token: jwtExpiringIn(expiresInSeconds),
  id_token: 'id-token',
  refresh_token: 'refresh-token',
});

/** The `grant_type` of a request to `/oauth/token`: a code exchange or a refresh. */
export const grantOf = (init?: RequestInit) =>
  new URLSearchParams(String(init?.body)).get('grant_type');

const PKCE_KEY = 'tinacms-tinacloud-pkce';

/**
 * Puts the page where TinaCloud sends the editor back to, with the sign-in
 * this tab started. Boot the app after it, as a page load does.
 */
export const returnFromTinaCloud = (
  query = 'code=the-code&state=the-state',
  pending: Record<string, string> | null = {
    clientId: 'abc',
    verifier: 'the-verifier',
    state: 'the-state',
    search: '?site=1',
    hash: '#/collections/posts',
  }
) => {
  if (pending) sessionStorage.setItem(PKCE_KEY, JSON.stringify(pending));
  window.history.replaceState(null, '', `/admin/?${query}`);
};

export const tinaCloudUser = {
  id: 'ada',
  email: 'ada@example.com',
  fullName: 'Ada Lovelace',
  verified: true,
  enabled: true,
};

/**
 * Answers the TinaCloud identity lookups that sign-in makes. Pass the request
 * `init` as well to answer the code exchange at `/oauth/token` with `tokens`.
 */
export const tinaCloudIdentity = (
  url: string,
  {
    user = tinaCloudUser,
    role = 'admin',
    tokens = loginTokens(),
  }: { user?: object; role?: string; tokens?: object } = {},
  init?: RequestInit
) => {
  if (url === TINACLOUD_TOKEN_URL) {
    return grantOf(init) === 'authorization_code'
      ? Response.json(tokens)
      : Response.json({ error: 'unexpected_grant' }, { status: 500 });
  }
  return Response.json(url.endsWith('/currentUser') ? user : { role });
};
