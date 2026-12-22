import { TokenObject } from '@tinacms/schema-tools';
import { useEffect, useRef, useState } from 'react';
import {
  AUTH_TOKEN_KEY,
  authenticate,
  PKCE_STORAGE_KEY,
  redirectAbandoned,
} from './authenticate';
import {
  canBindTokens,
  createProof,
  discardSigningKey,
  isBoundToken,
  newSessionId,
  newSigningKey,
  restoreKeyRecord,
  storeKeyPair,
  tokenEndpoint,
  withSessionLock,
} from './boundKey';

export interface AuthRedirectParams {
  code: string | null;
  state: string | null;
  error: string | null;
  onLogin?: (token: TokenObject) => Promise<void>;
}

export type AuthRedirectStatus =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'failed'; message: string };

export const NO_PROJECT_ACCESS_MESSAGE =
  'This account does not have access to this project. Log in with a different account.';
export const LOGIN_FAILED_MESSAGE =
  'We could not log you in. Please try again.';

class TokenExchangeError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'TokenExchangeError';
  }
}

class OnLoginError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'OnLoginError';
  }
}

const isNoProjectAccess = (err: unknown): boolean =>
  err instanceof TokenExchangeError && err.status === 403;

const failureMessage = (err: unknown): string => {
  if (err instanceof OnLoginError) {
    return err.message || LOGIN_FAILED_MESSAGE;
  }
  if (isNoProjectAccess(err)) {
    return NO_PROJECT_ACCESS_MESSAGE;
  }
  return LOGIN_FAILED_MESSAGE;
};

const ACCOUNT_SELECTION_KEY = 'tinacms-auth-select';
const ACCOUNT_SELECTION_WINDOW_MS = 10 * 60 * 1000;

/**
 * Records an automatic trip to account selection and says whether one may be
 * made now: at most one per window, so an identity that ignores the request
 * cannot send the editor round in a loop. No storage, no trip.
 */
const claimAccountSelection = (): boolean => {
  try {
    const last = sessionStorage.getItem(ACCOUNT_SELECTION_KEY);
    const since = Date.now() - Number(last);
    if (last !== null && since >= 0 && since < ACCOUNT_SELECTION_WINDOW_MS) {
      return false;
    }
    sessionStorage.setItem(ACCOUNT_SELECTION_KEY, String(Date.now()));
    return true;
  } catch {
    return false;
  }
};

const clearAccountSelection = () => {
  try {
    sessionStorage.removeItem(ACCOUNT_SELECTION_KEY);
  } catch {
    // nothing was recorded
  }
};

/**
 * @param bindTokens sign in with a proof and store a bound refresh token.
 * Only a provider that keeps its tokens in localStorage can read that entry
 * (TinaCloudAuthProvider with tokenStorage 'LOCAL_STORAGE'), and only a
 * browser with the Web Locks API binds; otherwise the plain tokens are stored
 * as they always were.
 */
export const useTinaAuthRedirect = (
  params: AuthRedirectParams,
  enabled = true,
  bindTokens = false
): AuthRedirectStatus => {
  const { code, state, error, onLogin } = params;
  const [result, setResult] = useState<AuthRedirectStatus>(() =>
    enabled && (error || (code && state))
      ? { status: 'pending' }
      : { status: 'idle' }
  );
  // the code this hook instance has already sent: guards StrictMode's second
  // run of the effect. A remount is not covered; only one exchange of a code
  // can succeed, and each run stores only its own key.
  const exchangedCode = useRef<string | null>(null);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const fail = (message: string) => {
      window.history.replaceState({}, '', window.location.pathname);
      setResult({ status: 'failed', message });
    };

    if (error) {
      console.error('Auth error:', error);
      fail(LOGIN_FAILED_MESSAGE);
      return;
    }

    if (!code || !state) {
      return;
    }

    if (exchangedCode.current === code) {
      return;
    }
    exchangedCode.current = code;

    const pkceData = JSON.parse(
      localStorage.getItem(PKCE_STORAGE_KEY) || 'null'
    );
    if (!pkceData) {
      console.error('No PKCE data found in localStorage');
      fail(LOGIN_FAILED_MESSAGE);
      return;
    }

    if (pkceData.state !== state) {
      console.error('State mismatch - possible CSRF attack');
      localStorage.removeItem(PKCE_STORAGE_KEY);
      fail(LOGIN_FAILED_MESSAGE);
      return;
    }

    const { code_verifier, client_id, identity_api_url } = pkceData;
    const redirectUri = window.location.origin + window.location.pathname;

    const tokenParams = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id,
      code_verifier,
    });

    const tokenUrl = tokenEndpoint(`${identity_api_url}`);
    let keyPair: CryptoKeyPair | null = null;

    const exchange = async () => {
      // always a new key; it replaces the project's key only once identity has
      // bound a token to it
      keyPair =
        bindTokens && canBindTokens() ? await newSigningKey(client_id) : null;
      let proofSent = false;
      const post = async (withProof: boolean, nonce?: string) => {
        const body = new URLSearchParams(tokenParams);
        const proof =
          withProof && keyPair && (await createProof(keyPair, tokenUrl, nonce));
        if (proof) {
          body.set('dpop', proof);
          proofSent = true;
        }
        const res = await fetch(tokenUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: body.toString(),
        });
        return { res, data: await res.json(), proofSent: !!proof };
      };
      let answer = await post(true);
      // identity has not redeemed the code when it asks for a nonce
      if (
        answer.proofSent &&
        answer.res.status === 400 &&
        answer.data?.error === 'use_dpop_nonce' &&
        typeof answer.data.dpop_nonce === 'string'
      ) {
        answer = await post(true, answer.data.dpop_nonce);
      }
      // nor when it cannot accept the proof: sign in without one
      if (
        answer.proofSent &&
        answer.res.status === 400 &&
        answer.data?.message === 'invalid proof'
      ) {
        answer = await post(false);
      }
      return { ...answer, proofSent };
    };

    exchange()
      .then(({ res, data, proofSent }) => {
        if (!res.ok) {
          throw new TokenExchangeError(
            data.message ||
              data.error ||
              `Token exchange failed: ${res.status}`,
            res.status
          );
        }
        if (data.error) {
          throw new Error(data.error);
        }
        return { data, proofSent };
      })
      .then(async ({ data, proofSent }) => {
        const bound = bindTokens && isBoundToken(data.refresh_token);
        const store = async () => {
          // a bound token is useless without the key that signed for it: keep
          // the key before the token, and keep neither if the key cannot be
          const replaced =
            bound && keyPair ? await storeKeyPair(client_id, keyPair) : null;
          if (bound && !replaced) {
            throw new Error('The signing key could not be stored');
          }
          try {
            localStorage.setItem(
              AUTH_TOKEN_KEY,
              JSON.stringify(
                bound
                  ? {
                      refresh_token: data.refresh_token,
                      dpop_nonce:
                        typeof data.dpop_nonce === 'string'
                          ? data.dpop_nonce
                          : undefined,
                      sid: newSessionId(),
                      client_id,
                    }
                  : {
                      access_token: data.access_token,
                      refresh_token: data.refresh_token,
                      ...(proofSent ? { bind_checked_at: Date.now() } : {}),
                    }
              )
            );
          } catch (e) {
            if (replaced && keyPair) {
              await restoreKeyRecord(client_id, keyPair, replaced.previous);
            }
            throw e;
          }
        };

        localStorage.removeItem(PKCE_STORAGE_KEY);
        window.history.replaceState({}, '', window.location.pathname);
        // the session is stored only after onLogin, so a reload while it is
        // pending lands back on the login screen
        try {
          await onLogin?.({
            access_token: data.access_token,
            refresh_token: data.refresh_token,
          });
        } catch (e) {
          throw new OnLoginError(e);
        }
        await withSessionLock(client_id, store, store);
        if (!bound && keyPair) {
          void discardSigningKey(client_id);
        }
        clearAccountSelection();
        window.location.reload();
      })
      .catch(async (err) => {
        console.error('Token exchange failed:', err);
        localStorage.removeItem(PKCE_STORAGE_KEY);
        if (keyPair) {
          void discardSigningKey(client_id);
        }
        if (
          isNoProjectAccess(err) &&
          typeof client_id === 'string' &&
          typeof identity_api_url === 'string' &&
          claimAccountSelection()
        ) {
          window.history.replaceState({}, '', window.location.pathname);
          try {
            await authenticate(client_id, identity_api_url, {
              selectAccount: true,
              reason: 'no_access',
            });
            await redirectAbandoned();
          } catch (e) {
            console.error('Account selection failed:', e);
          }
        }
        fail(failureMessage(err));
      });
  }, [code, state, error, enabled, bindTokens]);

  return result;
};
