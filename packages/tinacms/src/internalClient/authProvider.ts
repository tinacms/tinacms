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
import {
  AUTH_REDIRECTING,
  AUTH_TOKEN_KEY,
  authenticate,
} from '../auth/authenticate';
import {
  canBindTokens,
  createProof,
  deleteKeyPair,
  discardSigningKey,
  findKeyPair,
  isBoundToken,
  newSessionId,
  newSigningKey,
  restoreKeyRecord,
  storeKeyPair,
  tokenEndpoint,
  withSessionLock,
} from '../auth/boundKey';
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
const MIN_FOLLOW_UP_TIMEOUT_MS = 2_000;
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

const BIND_CHECK_INTERVAL_MS = 60 * 60 * 1000;

type StoredTokens = TokenObject & {
  dpop_nonce?: string;
  sid?: string;
  client_id?: string;
  bind_checked_at?: number;
};

// identity answered a proof with a plain token less than an hour ago
const bindCheckedRecently = (tokens: StoredTokens | null | undefined) => {
  if (typeof tokens?.bind_checked_at !== 'number') {
    return false;
  }
  const since = Date.now() - tokens.bind_checked_at;
  return since >= 0 && since < BIND_CHECK_INTERVAL_MS;
};

const STORED_STRINGS = [
  'access_token',
  'id_token',
  'refresh_token',
  'dpop_nonce',
  'sid',
  'client_id',
] as const;

const parseStoredEntry = (
  raw: string | null,
  clientId: string
): StoredTokens | null | 'foreign' => {
  let value: unknown;
  try {
    value = JSON.parse(raw || 'null');
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  const record = value as Record<string, unknown>;
  const entry: StoredTokens = {};
  for (const field of STORED_STRINGS) {
    if (typeof record[field] === 'string') {
      entry[field] = record[field] as string;
    }
  }
  for (const field of ['access_token', 'id_token', 'refresh_token'] as const) {
    if (record[field] === null) {
      entry[field] = null;
    }
  }
  if (
    typeof record.bind_checked_at === 'number' &&
    Number.isFinite(record.bind_checked_at)
  ) {
    entry.bind_checked_at = record.bind_checked_at;
  }
  if (isBoundToken(entry.refresh_token) && entry.client_id !== clientId) {
    return 'foreign';
  }
  return entry;
};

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

export const isSessionCheckUnavailable = isSessionCheckUnavailableError;

type RefreshAttempt =
  | {
      kind: 'ok';
      tokens: TokenObject;
      nonce?: string;
      proofSent?: boolean;
      proofAnswered?: boolean;
    }
  | { kind: 'refused'; error: Error }
  | { kind: 'transient'; error: unknown; retryAfterSeconds: number | null };

type TokenAnswer =
  | RefreshAttempt
  | { kind: 'use_nonce'; nonce: string }
  | { kind: 'invalid_proof' };

type KeyGone = { kind: 'key_gone' };

type Continuation = () => Promise<TokenObject>;
type RefreshOutcome = TokenObject | Continuation;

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
  setToken: (_token: StoredTokens | null) => void;
  getToken: () => Promise<TokenObject>;
  private readStoredToken?: () => StoredTokens | null;
  readonly bindsTokens: boolean = false;
  // the access token for a bound refresh token lives in memory only
  private boundSession?: TokenObject;
  private boundSessionSid?: string;
  private upgradeChecked = false;
  private keyStoreUnusable = false;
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
        this.bindsTokens = true;
        this.getToken = async function () {
          const tokens = this.readStoredToken?.();
          if (!tokens) {
            this.boundSession = undefined;
            return {
              access_token: null,
              id_token: null,
              refresh_token: null,
            };
          }
          if (isBoundToken(tokens.refresh_token)) {
            if (tokens.sid !== this.boundSessionSid) {
              // a different sign-in was stored: our access token is not its
              this.boundSession = undefined;
            }
            return this.refreshIfNeeded(
              { ...this.boundSession, refresh_token: tokens.refresh_token },
              true
            );
          }
          return this.refreshIfNeeded(tokens, true, this.shouldUpgrade(tokens));
        };
        this.setToken = function (token) {
          localStorage.setItem(AUTH_TOKEN_KEY, JSON.stringify(token, null, 2));
        };
        this.readStoredToken = () => {
          const entry = parseStoredEntry(
            localStorage.getItem(AUTH_TOKEN_KEY),
            this.clientId
          );
          // another project's session is not ours to use or change
          return entry === 'foreign' ? null : entry;
        };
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
    if (result === AUTH_REDIRECTING) {
      return result;
    }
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
    if (this.bindsTokens) {
      this.boundSession = undefined;
      const entry = parseStoredEntry(
        localStorage.getItem(AUTH_TOKEN_KEY),
        this.clientId
      );
      if (entry !== 'foreign') {
        localStorage.removeItem(AUTH_TOKEN_KEY);
      }
      await deleteKeyPair(this.clientId);
      return;
    }
    this.setToken(null);
  }

  // Only a WorkOS session is upgraded: a Cognito one carries an id token.
  private shouldUpgrade(tokens: StoredTokens): boolean {
    if (
      this.upgradeChecked ||
      this.keyStoreUnusable ||
      !tokens.refresh_token ||
      tokens.id_token ||
      bindCheckedRecently(tokens)
    ) {
      return false;
    }
    this.upgradeChecked = true;
    return canBindTokens();
  }

  async getRefreshedToken(tokens: TokenObject): Promise<TokenObject> {
    return this.refreshIfNeeded(tokens, true);
  }

  private async refreshIfNeeded(
    tokens: TokenObject,
    rereadOnRefusal: boolean,
    upgrade = false
  ): Promise<TokenObject> {
    const { access_token, id_token, refresh_token } = tokens;
    if (!access_token && !isBoundToken(refresh_token)) {
      throw new Error('Unable to refresh auth tokens: missing access_token');
    }
    const exp = access_token ? this.accessTokenExpiry(access_token) : 0;
    const nowSeconds = Date.now() / 1000;
    const due = nowSeconds >= exp - REFRESH_EARLY_SECONDS;

    if (!upgrade && !due) {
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
      flight = this.startRefresh(current, rereadOnRefusal, !due);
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
    const result = Promise.race([
      flight.result,
      flight.degraded.then(() =>
        readStoredToken() ? current : { ...LOGGED_OUT_TOKENS }
      ),
    ]);
    return upgrade ? result.catch(() => current) : result;
  }

  private startRefresh(
    sent: TokenObject,
    rereadOnRefusal: boolean,
    upgradeOnly: boolean
  ): RefreshFlight {
    let markDegraded: () => void = () => {};
    const degraded = new Promise<void>((resolve) => {
      markDegraded = resolve;
    });
    const result = this.runRefresh(
      sent,
      rereadOnRefusal,
      () => markDegraded(),
      upgradeOnly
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
    onDegraded: () => void,
    upgradeOnly: boolean
  ): Promise<TokenObject> {
    const stored = this.readStoredToken?.();
    const binds =
      this.bindsTokens &&
      !this.keyStoreUnusable &&
      !isBoundToken(sent.refresh_token) &&
      !sent.id_token &&
      !(
        stored?.refresh_token === sent.refresh_token &&
        bindCheckedRecently(stored)
      );
    let outcome: RefreshOutcome;
    if (binds) {
      outcome = await this.bindPlainToken(
        sent,
        rereadOnRefusal,
        onDegraded,
        upgradeOnly
      );
    } else if (this.bindsTokens && isBoundToken(sent.refresh_token)) {
      outcome = await this.refreshBoundToken(sent, rereadOnRefusal, onDegraded);
    } else {
      outcome = await this.refreshWith(sent, null, rereadOnRefusal, onDegraded);
    }
    return typeof outcome === 'function' ? outcome() : outcome;
  }

  private async refreshBoundToken(
    sent: TokenObject,
    rereadOnRefusal: boolean,
    onDegraded: () => void
  ): Promise<RefreshOutcome> {
    const refresh = () =>
      this.refreshWith(sent, null, rereadOnRefusal, onDegraded);
    return withSessionLock(
      this.clientId,
      async () => {
        const stored = this.readStoredToken?.();
        if (stored?.refresh_token !== sent.refresh_token) {
          return (
            (stored && this.continueWithStored(stored, sent, true)) ?? {
              ...LOGGED_OUT_TOKENS,
            }
          );
        }
        return refresh();
      },
      refresh,
      onDegraded
    );
  }

  // Binds only to a key made for this attempt, never one read from the store.
  // A continuation runs after the lock is released: it may need the lock
  // itself.
  private async bindPlainToken(
    sent: TokenObject,
    rereadOnRefusal: boolean,
    onDegraded: () => void,
    upgradeOnly: boolean
  ): Promise<RefreshOutcome> {
    const withoutKey = () =>
      upgradeOnly
        ? sent
        : this.refreshWith(sent, null, rereadOnRefusal, onDegraded);
    return withSessionLock(
      this.clientId,
      async () => {
        const stored = this.readStoredToken?.();
        if (stored?.refresh_token !== sent.refresh_token) {
          return (
            (stored && this.continueWithStored(stored, sent, true)) ?? {
              ...LOGGED_OUT_TOKENS,
            }
          );
        }
        const keyPair = await newSigningKey(this.clientId);
        if (!keyPair) {
          this.keyStoreUnusable = true;
          return withoutKey();
        }
        try {
          return await this.refreshWith(
            sent,
            keyPair,
            rereadOnRefusal,
            onDegraded
          );
        } finally {
          await discardSigningKey(this.clientId);
        }
      },
      withoutKey,
      // the lock is taken, by a tab binding or signing in: a caller whose token
      // is still valid need not wait
      onDegraded
    );
  }

  private async refreshWith(
    sent: TokenObject,
    plainKey: CryptoKeyPair | null,
    rereadOnRefusal: boolean,
    onDegraded: () => void
  ): Promise<RefreshOutcome> {
    const bound = isBoundToken(sent.refresh_token);
    const startedWith = this.readStoredToken?.();
    const startSid = startedWith?.sid;
    let nonce = startedWith?.dpop_nonce;
    const tokenUrl = tokenEndpoint(this.identityApiUrl);
    const transient = (message: string): RefreshAttempt => ({
      kind: 'transient',
      error: new Error(`Unable to refresh auth tokens: ${message}`),
      retryAfterSeconds: null,
    });

    const send = async (
      timeoutMs: number
    ): Promise<RefreshAttempt | KeyGone> => {
      const deadline = Date.now() + timeoutMs;
      let keyPair = plainKey;
      if (bound) {
        // read on every attempt, so a retry sees a store that works again
        const found = this.bindsTokens
          ? await findKeyPair(this.clientId)
          : 'missing';
        if (found === 'missing') {
          return { kind: 'key_gone' };
        }
        if (found === 'failed') {
          return transient('the signing key could not be read');
        }
        keyPair = found;
      }
      let proofSent = false;
      let nonceAnswers = 0;
      while (true) {
        const proof = keyPair && (await createProof(keyPair, tokenUrl, nonce));
        if (bound && !proof) {
          return transient('the proof could not be signed');
        }
        proofSent ||= !!proof;
        const timeLeft = deadline - Date.now();
        if (timeLeft < MIN_FOLLOW_UP_TIMEOUT_MS) {
          return transient('no time was left in this attempt');
        }
        const answer = await this.requestRefresh(
          sent.refresh_token,
          timeLeft,
          proof || null
        );
        if (
          answer.kind === 'invalid_proof' ||
          (answer.kind === 'refused' && !bound && proof)
        ) {
          // a refusal that came with a proof says nothing about the plain
          // token: send it again without one
          keyPair = null;
          continue;
        }
        if (answer.kind === 'use_nonce') {
          nonce = answer.nonce;
          nonceAnswers += 1;
          if (nonceAnswers < 2) {
            continue;
          }
          return transient('the proof nonce was refused twice');
        }
        return answer.kind === 'ok'
          ? { ...answer, proofSent, proofAnswered: !!proof }
          : answer;
      }
    };

    const firstSentAt = Date.now();
    let attempt = await send(FIRST_ATTEMPT_TIMEOUT_MS);

    if (attempt.kind === 'transient') {
      onDegraded();
      const retryAfterMs =
        Math.min(attempt.retryAfterSeconds ?? 1, MAX_RETRY_AFTER_SECONDS) *
        1000;
      const untilRetryMark = firstSentAt + RETRY_SENT_WITHIN_MS - Date.now();
      await sleep(Math.max(0, Math.min(retryAfterMs, untilRetryMark)));
      attempt = await send(
        Math.max(
          MIN_RETRY_TIMEOUT_MS,
          firstSentAt + REFRESH_DEADLINE_MS - Date.now()
        )
      );
    }

    if (attempt.kind === 'key_gone') {
      this.boundSession = undefined;
      const stored = this.readStoredToken?.();
      // the token is useless without the key that signs for it
      if (stored?.refresh_token === sent.refresh_token) {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        return { ...LOGGED_OUT_TOKENS };
      }
      return (
        (stored && this.continueWithStored(stored, sent, true)) ?? {
          ...LOGGED_OUT_TOKENS,
        }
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
        stored?.refresh_token &&
        stored.refresh_token !== sent.refresh_token
      ) {
        const next = this.continueWithStored(stored, sent, false);
        if (next) {
          return next;
        }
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
    const storedChanged = stored.refresh_token !== sent.refresh_token;
    const sidChanged = stored.sid !== startSid;
    if (this.bindsTokens && sidChanged && storedChanged) {
      // this result belongs to the sign-in that was replaced
      return (
        this.continueWithStored(stored, sent, true) ?? { ...LOGGED_OUT_TOKENS }
      );
    }
    // the stored entry still holds the token sent: the result is its own,
    // even if something rewrote its sid
    if (this.bindsTokens && isBoundToken(newToken.refresh_token)) {
      if (storedChanged && !isBoundToken(stored.refresh_token)) {
        return stored;
      }
      if (!bound && !attempt.proofAnswered && !storedChanged) {
        throw new Error('Unable to refresh auth tokens', {
          cause: new Error('A bound token came back without a proof'),
        });
      }
      let replaced: { previous: unknown } | null = null;
      if (plainKey && !storedChanged) {
        replaced = await storeKeyPair(this.clientId, plainKey);
        // as at sign-in: never store a bound token without its key
        if (!replaced) {
          this.keyStoreUnusable = true;
          // identity keeps no record of the plain token: it works again for
          // as long as the upstream session still accepts it
          return this.refreshWith(sent, null, rereadOnRefusal, onDegraded);
        }
        const now = this.readStoredToken?.();
        if (now?.refresh_token !== sent.refresh_token) {
          await restoreKeyRecord(this.clientId, plainKey, replaced.previous);
          return (
            (now && this.continueWithStored(now, sent, true)) ?? {
              ...LOGGED_OUT_TOKENS,
            }
          );
        }
      }
      // another tab's newer bound token for the same sign-in is not a
      // conflict: keep ours in memory
      this.boundSession = newToken;
      this.boundSessionSid = stored.sid;
      if (!storedChanged) {
        const sid = stored.sid ?? newSessionId();
        this.boundSessionSid = sid;
        try {
          this.setToken({
            refresh_token: newToken.refresh_token,
            dpop_nonce: attempt.nonce ?? nonce,
            sid,
            client_id: this.clientId,
          });
        } catch (e) {
          if (plainKey && replaced) {
            await restoreKeyRecord(this.clientId, plainKey, replaced.previous);
          }
          throw e;
        }
      }
      return newToken;
    }
    if (storedChanged) {
      return stored;
    }
    // identity was offered a proof and did not bind: do not force an upgrade
    // on every load for a while
    const bindCheckedAt = attempt.proofSent
      ? Date.now()
      : stored.bind_checked_at;
    this.setToken(
      bindCheckedAt === undefined
        ? newToken
        : { ...newToken, bind_checked_at: bindCheckedAt }
    );
    return newToken;
  }

  /**
   * Never re-enters refreshIfNeeded with the token that was sent, so the
   * flight this is called from cannot end up awaiting itself. The caller runs
   * the continuation once it holds no session lock.
   */
  private continueWithStored(
    stored: StoredTokens,
    sent: TokenObject,
    reuseSession: boolean
  ): Continuation | null {
    if (
      typeof stored.refresh_token !== 'string' ||
      stored.refresh_token === sent.refresh_token
    ) {
      return null;
    }
    if (isBoundToken(stored.refresh_token)) {
      // this tab may already hold an access token for the stored sign-in
      const session =
        reuseSession && this.boundSessionSid === stored.sid
          ? this.boundSession
          : undefined;
      return () =>
        this.refreshIfNeeded(
          { ...session, refresh_token: stored.refresh_token },
          false
        );
    }
    if (stored.access_token) {
      return () => this.refreshIfNeeded(stored, false);
    }
    return null;
  }

  private async requestRefresh(
    refreshToken: string,
    timeoutMs: number,
    proof: string | null
  ): Promise<TokenAnswer> {
    const tokenUrl = tokenEndpoint(this.identityApiUrl);
    const params = new URLSearchParams();
    params.set('grant_type', 'refresh_token');
    params.set('refresh_token', refreshToken);
    params.set('client_id', this.clientId);
    if (proof) {
      params.set('dpop', proof);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(tokenUrl, {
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
          nonce:
            typeof val.dpop_nonce === 'string' ? val.dpop_nonce : undefined,
        };
      }
      if (proof && res.status === 400) {
        const val = await res.json().catch((e: unknown) => {
          if (e instanceof SyntaxError) {
            return null;
          }
          throw e;
        });
        if (
          val?.error === 'use_dpop_nonce' &&
          typeof val.dpop_nonce === 'string'
        ) {
          return { kind: 'use_nonce', nonce: val.dpop_nonce };
        }
        if (!isBoundToken(refreshToken) && val?.message === 'invalid proof') {
          return { kind: 'invalid_proof' };
        }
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
  // an access token that cannot be read counts as expired
  private accessTokenExpiry(token: string): number {
    try {
      const exp = this.parseJwt(token)?.exp;
      return typeof exp === 'number' && Number.isFinite(exp) ? exp : 0;
    } catch {
      return 0;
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
