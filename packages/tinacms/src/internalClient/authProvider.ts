import {
  AuthProvider,
  LoginStrategy,
  TokenObject,
} from '@tinacms/schema-tools';
import { isErrorNamed } from '@toolkit/core/errors';
import {
  isSessionCheckUnavailableError,
  SessionCheckUnavailableError,
} from '@toolkit/core/session-expired';
import { AUTH_TOKEN_KEY, authenticate } from '../auth/authenticate';
import DefaultSessionProvider from '../auth/defaultSessionProvider';
import { bearerToken } from './bearerToken';

type Input = Parameters<AuthProvider['fetchWithToken']>[0];
type Init = Parameters<AuthProvider['fetchWithToken']>[1];
type FetchReturn = ReturnType<AuthProvider['fetchWithToken']>;

const REFRESH_EARLY_SECONDS = 120;
const FIRST_ATTEMPT_TIMEOUT_MS = 11_000;
const STILL_VALID_MARGIN_SECONDS = FIRST_ATTEMPT_TIMEOUT_MS / 1000 + 4;
const RETRY_SENT_WITHIN_MS = 15_000;
const REFRESH_DEADLINE_MS = 25_000;
const MIN_RETRY_TIMEOUT_MS = 10_000;
const MAX_RETRY_AFTER_SECONDS = 5;
const COOL_DOWN_BASE_SECONDS = 2;
const MAX_COOL_DOWN_SECONDS = 30;

const LOGGED_OUT_TOKENS: TokenObject = {
  access_token: null,
  id_token: null,
  refresh_token: null,
};

export class TokenRefreshUnavailableError extends SessionCheckUnavailableError {
  constructor(cause: unknown) {
    super(
      'Unable to refresh auth tokens: TinaCloud is temporarily unavailable',
      {
        cause,
      }
    );
    this.name = 'TokenRefreshUnavailableError';
  }
}

export const isTokenRefreshUnavailableError = (
  error: unknown
): error is TokenRefreshUnavailableError =>
  error instanceof TokenRefreshUnavailableError ||
  isErrorNamed(error, 'TokenRefreshUnavailableError');

export class FetchFailedError extends SessionCheckUnavailableError {
  constructor(cause: unknown) {
    super('Unable to reach TinaCloud', { cause });
    this.name = 'FetchFailedError';
  }
}

export const isFetchFailedError = (error: unknown): error is FetchFailedError =>
  error instanceof FetchFailedError || isErrorNamed(error, 'FetchFailedError');

export const isSessionCheckUnavailable = (error: unknown) =>
  isSessionCheckUnavailableError(error) ||
  isFetchFailedError(error) ||
  isTokenRefreshUnavailableError(error);

type RefreshAttempt =
  | { kind: 'ok'; tokens: TokenObject }
  | { kind: 'refused'; error: Error }
  | { kind: 'transient'; error: unknown; retryAfterSeconds: number | null };

type RefreshFlight = {
  refreshToken: string;
  result: Promise<TokenObject>;
  degraded: Promise<void>;
};

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

const parseRetryAfter = (res: Response): number | null => {
  const value = res.headers?.get?.('Retry-After');
  if (!value || !/^\d+$/.test(value.trim())) {
    return null;
  }
  return Number(value.trim());
};

export abstract class AbstractAuthProvider implements AuthProvider {
  /**
   * Turns a tokened 401 into the auth wall re-arming. The Client assigns this
   * automatically; AbstractAuthProvider.fetchWithToken invokes it. A provider
   * that implements its own fetchWithToken must invoke it itself.
   */
  sessionExpiredListener?: () => void;

  /**
   * Wraps the normal fetch function with same API but adds the authorization header token.
   *
   * @example
   * const test = await tinaCloudClient.fetchWithToken(`/mycustomAPI/thing/one`) // the token will be passed in the authorization header
   *
   * @param input fetch function input
   * @param init fetch function init
   */
  async fetchWithToken(input: Input, init: Init): FetchReturn {
    return this.fetchWithAccessToken(input, init, await this.getAccessToken());
  }

  protected async fetchWithAccessToken(
    input: Input,
    init: Init,
    accessToken: string | null
  ): FetchReturn {
    const headers = init?.headers || {};
    if (accessToken) {
      headers['Authorization'] = 'Bearer ' + accessToken;
    }
    const res = await fetch(input, {
      ...(init || {}),
      headers: new Headers(headers),
    });
    // a 401 without a token is just "not logged in", not an expired session
    if (res.status === 401 && accessToken) {
      this.sessionExpiredListener?.();
    }
    return res;
  }

  async getAccessToken(): Promise<string | null> {
    return bearerToken(await this.getToken());
  }

  async authorize(context?: any): Promise<any> {
    // by default, the existence of a token is enough to be authorized
    return this.getToken();
  }
  async isAuthorized(context?: any): Promise<boolean> {
    return !!(await this.authorize(context));
  }

  async isAuthenticated(): Promise<boolean> {
    return !!(await this.getUser());
  }

  getLoginStrategy(): LoginStrategy {
    return 'Redirect';
  }

  /**
   * A React component that renders the custom UI for the login screen.
   * Set the LoginStrategy to LoginScreen when providing this function.
   */
  getLoginScreen() {
    return null;
  }

  getSessionProvider() {
    return DefaultSessionProvider;
  }

  abstract getToken();
  abstract getUser();
  abstract logout();
  abstract authenticate(props?: Record<string, string>);
}

export class TinaCloudAuthProvider extends AbstractAuthProvider {
  clientId: string;
  identityApiUrl: string;
  frontendUrl: string;
  token: TokenObject; // used with memory storage
  hasWarnedNoSession = false;
  setToken: (_token: TokenObject | null) => void;
  getToken: () => Promise<TokenObject>;
  private readStoredToken?: () => TokenObject | null;
  private refreshInFlight?: RefreshFlight;
  private refusedRefreshToken?: string;
  private refreshNotBefore = 0;
  private consecutiveTransientFailures = 0;
  private lastTransientError?: unknown;

  constructor({
    clientId,
    identityApiUrl,
    tokenStorage = 'MEMORY',
    frontendUrl,
    ...options
  }: {
    clientId: string;
    identityApiUrl: string;
    tokenStorage?: 'MEMORY' | 'LOCAL_STORAGE' | 'CUSTOM';
    getTokenFn?: () => Promise<TokenObject>;
    frontendUrl: string;
  }) {
    super();
    this.frontendUrl = frontendUrl;
    this.clientId = clientId;
    this.identityApiUrl = identityApiUrl;
    switch (tokenStorage) {
      case 'LOCAL_STORAGE':
        this.getToken = async function () {
          const tokens = JSON.parse(
            localStorage.getItem(AUTH_TOKEN_KEY) || null
          );
          if (tokens) {
            return await this.getRefreshedToken(tokens);
          } else {
            return {
              access_token: null,
              id_token: null,
              refresh_token: null,
            };
          }
        };
        this.setToken = function (token) {
          localStorage.setItem(AUTH_TOKEN_KEY, JSON.stringify(token, null, 2));
        };
        this.readStoredToken = () =>
          JSON.parse(localStorage.getItem(AUTH_TOKEN_KEY) || null);
        break;
      case 'MEMORY':
        this.getToken = async () => {
          if (this.token) {
            return await this.getRefreshedToken(this.token);
          } else {
            return {
              access_token: null,
              id_token: null,
              refresh_token: null,
            };
          }
        };
        this.setToken = (token: TokenObject) => {
          this.token = token;
        };
        this.readStoredToken = () => this.token ?? null;
        break;
      case 'CUSTOM':
        if (!options.getTokenFn) {
          throw new Error(
            'When CUSTOM token storage is selected, a getTokenFn must be provided'
          );
        }
        this.getToken = options.getTokenFn;
        break;
    }
  }
  async authenticate() {
    const result = await authenticate(
      this.clientId,
      this.identityApiUrl,
      this.frontendUrl
    );
    if (result) {
      this.setToken(result);
      return result;
    }
  }
  async getUser() {
    if (!this.clientId) {
      return null;
    }

    const url = `${this.identityApiUrl}/v2/apps/${this.clientId}/currentUser`;

    try {
      if (!(await this.getAccessToken())) {
        if (!this.hasWarnedNoSession) {
          this.hasWarnedNoSession = true;
          console.warn(
            'TinaCMS: no TinaCloud session found. If login fails, check the console inside the login popup window for the underlying error.'
          );
        }
        return null;
      }
      const fetchUser = async () => {
        const accessToken = await this.getAccessToken();
        try {
          return await this.fetchWithAccessToken(
            url,
            { method: 'GET' },
            accessToken
          );
        } catch (e) {
          throw new FetchFailedError(e);
        }
      };
      let res: Awaited<FetchReturn>;
      try {
        res = await fetchUser();
      } catch (networkError) {
        // one transient identity-API failure must not read as "logged out"
        // and eject the user; retry once, then let callers treat it as an
        // error rather than an expired session
        console.warn('TinaCMS: session check failed, retrying.', networkError);
        await new Promise((resolve) => setTimeout(resolve, 300));
        res = await fetchUser();
      }
      if (res.status === 429 || res.status >= 500) {
        throw new FetchFailedError(
          new Error(`TinaCloud session check failed (status ${res.status})`)
        );
      }
      const val = await res.json().catch((e: unknown) => {
        if (res.status === 200) {
          throw new FetchFailedError(e);
        }
        throw e;
      });
      if (!res.status.toString().startsWith('2')) {
        console.error(
          `TinaCMS: TinaCloud session check failed (status ${res.status}).`,
          val?.error ?? val
        );
        return null;
      }
      return val;
    } catch (e) {
      if (isSessionCheckUnavailable(e)) {
        throw e;
      }
      console.error(e);
      return null;
    }
  }
  async logout() {
    this.setToken(null);
  }

  async getRefreshedToken(tokens: TokenObject): Promise<TokenObject> {
    return this.refreshIfNeeded(tokens, true);
  }

  private async refreshIfNeeded(
    tokens: TokenObject,
    rereadOnRefusal: boolean
  ): Promise<TokenObject> {
    const { access_token, id_token, refresh_token } = tokens;
    if (!access_token) {
      throw new Error('Unable to refresh auth tokens: missing access_token');
    }
    const { exp } = this.parseJwt(access_token);
    const nowSeconds = Date.now() / 1000;

    if (nowSeconds < exp - REFRESH_EARLY_SECONDS) {
      return { access_token, id_token, refresh_token };
    }

    const current = { access_token, id_token, refresh_token };

    if (!refresh_token) {
      if (nowSeconds < exp) {
        return current;
      }
      throw new Error('Unable to refresh auth tokens: missing refresh_token');
    }

    if (refresh_token === this.refusedRefreshToken) {
      throw new Error('Unable to refresh auth tokens', {
        cause: new Error('The refresh token was already refused'),
      });
    }

    const stillValid = nowSeconds < exp - STILL_VALID_MARGIN_SECONDS;

    let flight = this.refreshInFlight;
    if (flight?.refreshToken !== refresh_token) {
      if (Date.now() < this.refreshNotBefore) {
        if (stillValid) {
          return current;
        }
        throw new TokenRefreshUnavailableError(this.lastTransientError);
      }
      flight = this.startRefresh(current, rereadOnRefusal);
    }

    if (!stillValid) {
      return flight.result;
    }
    const readStoredToken = this.readStoredToken;
    if (!readStoredToken) {
      return flight.result.catch((error: unknown) => {
        if (isTokenRefreshUnavailableError(error)) {
          return current;
        }
        throw error;
      });
    }
    return Promise.race([
      flight.result,
      flight.degraded.then(() =>
        readStoredToken() ? current : { ...LOGGED_OUT_TOKENS }
      ),
    ]);
  }

  private startRefresh(
    sent: TokenObject,
    rereadOnRefusal: boolean
  ): RefreshFlight {
    let markDegraded: () => void = () => {};
    const degraded = new Promise<void>((resolve) => {
      markDegraded = resolve;
    });
    const result = this.runRefresh(sent, rereadOnRefusal, () =>
      markDegraded()
    ).finally(() => {
      if (this.refreshInFlight?.result === result) {
        this.refreshInFlight = undefined;
      }
    });
    const flight = { refreshToken: sent.refresh_token, degraded, result };
    this.refreshInFlight = flight;
    return flight;
  }

  private async runRefresh(
    sent: TokenObject,
    rereadOnRefusal: boolean,
    onDegraded: () => void
  ): Promise<TokenObject> {
    const firstSentAt = Date.now();
    let attempt = await this.requestRefresh(
      sent.refresh_token,
      FIRST_ATTEMPT_TIMEOUT_MS
    );

    if (attempt.kind === 'transient') {
      onDegraded();
      const retryAfterMs =
        Math.min(attempt.retryAfterSeconds ?? 1, MAX_RETRY_AFTER_SECONDS) *
        1000;
      const untilRetryMark = firstSentAt + RETRY_SENT_WITHIN_MS - Date.now();
      await sleep(Math.max(0, Math.min(retryAfterMs, untilRetryMark)));
      attempt = await this.requestRefresh(
        sent.refresh_token,
        Math.max(
          MIN_RETRY_TIMEOUT_MS,
          firstSentAt + REFRESH_DEADLINE_MS - Date.now()
        )
      );
    }

    if (attempt.kind === 'transient') {
      this.consecutiveTransientFailures += 1;
      this.lastTransientError = attempt.error;
      const coolDownSeconds = Math.max(
        attempt.retryAfterSeconds ?? 0,
        COOL_DOWN_BASE_SECONDS * 2 ** (this.consecutiveTransientFailures - 1)
      );
      this.refreshNotBefore =
        Date.now() + Math.min(coolDownSeconds, MAX_COOL_DOWN_SECONDS) * 1000;
      const error = new TokenRefreshUnavailableError(attempt.error);
      console.error(error);
      throw error;
    }

    if (attempt.kind === 'refused') {
      const stored = this.readStoredToken?.();
      if (
        rereadOnRefusal &&
        stored?.access_token &&
        stored.refresh_token &&
        stored.refresh_token !== sent.refresh_token
      ) {
        return this.refreshIfNeeded(stored, false);
      }
      this.refusedRefreshToken = sent.refresh_token;
      console.error(attempt.error);
      throw new Error('Unable to refresh auth tokens', {
        cause: attempt.error,
      });
    }

    this.consecutiveTransientFailures = 0;
    this.refreshNotBefore = 0;
    this.lastTransientError = undefined;

    const newToken = {
      ...attempt.tokens,
      refresh_token: attempt.tokens.refresh_token || sent.refresh_token,
    };
    if (!this.readStoredToken) {
      return newToken;
    }
    const stored = this.readStoredToken();
    if (!stored) {
      return { ...LOGGED_OUT_TOKENS };
    }
    if (stored.refresh_token !== sent.refresh_token) {
      return stored;
    }
    this.setToken(newToken);
    return newToken;
  }

  private async requestRefresh(
    refreshToken: string,
    timeoutMs: number
  ): Promise<RefreshAttempt> {
    const params = new URLSearchParams();
    params.set('grant_type', 'refresh_token');
    params.set('refresh_token', refreshToken);
    params.set('client_id', this.clientId);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.identityApiUrl}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
        signal: controller.signal,
      });
      const failure = new Error(
        `Unable to refresh auth tokens. Status: ${res.status}`
      );
      if (res.status === 200) {
        const val = await res.json();
        if (
          typeof val?.access_token !== 'string' ||
          !val.access_token ||
          val.refresh_token === ''
        ) {
          return {
            kind: 'transient',
            error: new Error(
              'Unable to refresh auth tokens: the response carried no tokens'
            ),
            retryAfterSeconds: null,
          };
        }
        return {
          kind: 'ok',
          tokens: {
            access_token: val.access_token,
            id_token: val.id_token,
            refresh_token: val.refresh_token,
          },
        };
      }
      if ([400, 401, 403].includes(res.status)) {
        return { kind: 'refused', error: failure };
      }
      return {
        kind: 'transient',
        error: failure,
        retryAfterSeconds: parseRetryAfter(res),
      };
    } catch (e) {
      return { kind: 'transient', error: e, retryAfterSeconds: null };
    } finally {
      clearTimeout(timer);
    }
  }
  parseJwt(token) {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map(function (c) {
          return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
        })
        .join('')
    );
    return JSON.parse(jsonPayload);
  }
}

const LOCAL_CLIENT_KEY = 'tina.local.isLogedIn';

export class LocalAuthProvider extends AbstractAuthProvider {
  constructor() {
    super();
  }

  async authenticate() {
    localStorage.setItem(LOCAL_CLIENT_KEY, 'true');
    return { access_token: 'LOCAL', id_token: 'LOCAL', refresh_token: 'LOCAL' };
  }

  async getUser(): Promise<boolean> {
    return localStorage.getItem(LOCAL_CLIENT_KEY) === 'true';
  }
  async getToken() {
    return Promise.resolve({ access_token: 'LOCAL', refresh_token: 'LOCAL' });
  }
  async logout() {
    localStorage.removeItem(LOCAL_CLIENT_KEY);
  }
}
