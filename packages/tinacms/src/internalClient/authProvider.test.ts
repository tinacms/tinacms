import {
  AUTH_REDIRECTING,
  LOGGED_OUT_KEY_PREFIX,
  SILENT_ATTEMPT_KEY_PREFIX,
  TokenObject,
} from '../auth/authenticate';
import {
  isSessionCheckUnavailableError,
  SessionCheckUnavailableError,
} from '../toolkit/core';
import {
  FetchFailedError,
  isFetchFailedError,
  isSessionCheckUnavailable,
  isTokenRefreshUnavailableError,
  TinaCloudAuthProvider,
  TokenRefreshUnavailableError,
} from './authProvider';

const encode = (obj: Record<string, unknown>) =>
  Buffer.from(JSON.stringify(obj)).toString('base64url');

const makeJwt = (payload: Record<string, unknown>) =>
  `${encode({ alg: 'none' })}.${encode(payload)}.sig`;

const nearExpiryAccessToken = makeJwt({
  exp: Math.floor(Date.now() / 1000) + 60,
  client_id: 'client-id',
});

const freshAccessToken = makeJwt({
  exp: Math.floor(Date.now() / 1000) + 3600,
  client_id: 'client-id',
});

const buildProvider = (tokenStorage: 'MEMORY' | 'LOCAL_STORAGE' = 'MEMORY') =>
  new TinaCloudAuthProvider({
    clientId: 'client-id',
    identityApiUrl: 'https://identity.example.com',
    frontendUrl: 'https://app.example.com',
    tokenStorage,
  });

const stubFetch = (body: Record<string, unknown>) => {
  const fetchMock = vi.fn().mockResolvedValue({
    status: 200,
    json: vi.fn().mockResolvedValue(body),
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('TinaCloudAuthProvider getRefreshedToken', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const seed = (provider: TinaCloudAuthProvider, refreshToken: string) => {
    provider.setToken({
      access_token: nearExpiryAccessToken,
      id_token: 'id-token',
      refresh_token: refreshToken,
    });
  };

  const storedToken = (provider: TinaCloudAuthProvider): TokenObject =>
    provider.token;

  it('keeps the existing refresh token when the response does not include a new one', async () => {
    const provider = buildProvider();
    seed(provider, 'refresh-old');
    const fetchMock = stubFetch({
      access_token: 'new-access',
      id_token: 'new-id',
    });

    await provider.getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://identity.example.com/oauth/token',
      expect.objectContaining({
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: expect.stringContaining('grant_type=refresh_token'),
      })
    );
    expect(storedToken(provider)).toEqual({
      access_token: 'new-access',
      id_token: 'new-id',
      refresh_token: 'refresh-old',
    });
  });

  it('persists a rotated refresh token when the response includes one', async () => {
    const provider = buildProvider();
    seed(provider, 'refresh-old');
    stubFetch({
      access_token: 'new-access',
      id_token: 'new-id',
      refresh_token: 'refresh-new',
    });

    await provider.getToken();

    expect(storedToken(provider)).toEqual({
      access_token: 'new-access',
      id_token: 'new-id',
      refresh_token: 'refresh-new',
    });
  });
});

describe('TinaCloudAuthProvider getUser', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('skips the currentUser request when no token is stored', async () => {
    const provider = buildProvider();
    const fetchMock = stubFetch({});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const user = await provider.getUser();

    expect(user).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('fetches currentUser with the stored token', async () => {
    const provider = buildProvider();
    provider.setToken({
      access_token: freshAccessToken,
      id_token: 'id-token',
      refresh_token: 'refresh',
    });
    const fetchMock = stubFetch({ id: 'user-1' });
    const fetchWithAccessToken = vi.spyOn(
      provider as unknown as {
        fetchWithAccessToken: TinaCloudAuthProvider['fetchWithToken'];
      },
      'fetchWithAccessToken'
    );

    const user = await provider.getUser();

    expect(user).toEqual({ id: 'user-1' });
    expect(fetchWithAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://identity.example.com/v2/apps/client-id/currentUser'
    );
    expect(new Headers(init.headers).get('Authorization')).toBe(
      'Bearer id-token'
    );
  });

  it('returns null and logs the status on a non-2xx response', async () => {
    const provider = buildProvider();
    provider.setToken({
      access_token: freshAccessToken,
      id_token: 'id-token',
      refresh_token: 'refresh',
    });
    const fetchMock = vi.fn().mockResolvedValue({
      status: 401,
      json: vi.fn().mockResolvedValue({ error: 'unauthorized' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const user = await provider.getUser();

    expect(user).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('401'),
      'unauthorized'
    );
  });
});

describe('isSessionCheckUnavailable', () => {
  const named = (name: string) => Object.assign(new Error('x'), { name });

  it.each([
    ['the neutral error', new SessionCheckUnavailableError()],
    ['a fetch failure', new FetchFailedError(new TypeError('Failed to fetch'))],
    ['an unavailable refresh', new TokenRefreshUnavailableError(new Error())],
    [
      'a neutral error from another bundle',
      named('SessionCheckUnavailableError'),
    ],
    ['a fetch failure from another bundle', named('FetchFailedError')],
    [
      'an unavailable refresh from another bundle',
      named('TokenRefreshUnavailableError'),
    ],
  ])('is true for %s', (_label, error) => {
    expect(isSessionCheckUnavailable(error)).toBe(true);
  });

  it.each([
    ['a plain error', new Error('boom')],
    ['a TypeError', new TypeError('x is undefined')],
    ['a string', 'Unable to reach TinaCloud'],
  ])('is false for %s', (_label, error) => {
    expect(isSessionCheckUnavailable(error)).toBe(false);
  });

  it.each([
    ['a fetch failure', named('FetchFailedError')],
    ['an unavailable refresh', named('TokenRefreshUnavailableError')],
  ])(
    'agrees with the toolkit guard on %s from another bundle',
    (_label, error) => {
      expect(isSessionCheckUnavailableError(error)).toBe(true);
    }
  );

  it('keeps the TinaCloud errors as kinds of the neutral error', () => {
    const fetchFailed = new FetchFailedError(new Error());
    const unavailable = new TokenRefreshUnavailableError(new Error());

    expect(fetchFailed).toBeInstanceOf(SessionCheckUnavailableError);
    expect(unavailable).toBeInstanceOf(SessionCheckUnavailableError);
    expect(fetchFailed.name).toBe('FetchFailedError');
    expect(fetchFailed.message).toBe('Unable to reach TinaCloud');
    expect(unavailable.name).toBe('TokenRefreshUnavailableError');
    expect(unavailable.message).toBe(
      'Unable to refresh auth tokens: TinaCloud is temporarily unavailable'
    );
  });
});

describe('TinaCloudAuthProvider getAccessToken', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns null when no token is stored', async () => {
    expect(await buildProvider().getAccessToken()).toBeNull();
  });

  it('prefers the id token when both are stored', async () => {
    const provider = buildProvider();
    provider.setToken({
      access_token: freshAccessToken,
      id_token: 'id-token',
      refresh_token: 'refresh',
    });

    expect(await provider.getAccessToken()).toBe('id-token');
  });

  it('falls back to the access token when there is no id token', async () => {
    const provider = buildProvider();
    provider.getToken = async () => ({
      access_token: freshAccessToken,
      id_token: null,
      refresh_token: 'refresh',
    });

    expect(await provider.getAccessToken()).toBe(freshAccessToken);
  });

  it('sends the id token from fetchWithToken when both are stored', async () => {
    const provider = buildProvider();
    provider.setToken({
      access_token: freshAccessToken,
      id_token: 'id-token',
      refresh_token: 'refresh',
    });
    const fetchMock = stubFetch({});

    await provider.fetchWithToken('https://content.example.com/x', {});

    const [, init] = fetchMock.mock.calls[0];
    expect(new Headers(init.headers).get('Authorization')).toBe(
      'Bearer id-token'
    );
  });
});

describe('TinaCloudAuthProvider getUser resilience', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const withSession = (provider: TinaCloudAuthProvider) => {
    provider.getToken = vi
      .fn()
      .mockResolvedValue({ access_token: freshAccessToken } as TokenObject);
    return provider;
  };

  it('retries once and succeeds after a transient network failure', async () => {
    const provider = withSession(buildProvider());
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        status: 200,
        json: vi.fn().mockResolvedValue({ id: 'user-1' }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const user = await provider.getUser();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(user).toEqual({ id: 'user-1' });
  });

  it('throws rather than reporting logged-out when the identity API stays unreachable', async () => {
    const provider = withSession(buildProvider());
    const fetchMock = vi
      .fn()
      .mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    const outcome = await settle(provider.getUser());

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isFetchFailedError(outcome.error)).toBe(true);
      expect(outcome.error.cause).toBeInstanceOf(TypeError);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports null rather than throwing when the stored access token cannot be read', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    localStorage.setItem(
      'tinacms-auth',
      JSON.stringify({ access_token: 'abc', refresh_token: 'refresh' })
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValue(answer({ status: 401, body: {} }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await provider.getUser()).toBeNull();
    expect(
      fetchMock.mock.calls.filter(([url]) => url.endsWith('/currentUser'))
    ).toHaveLength(0);
    localStorage.clear();
  });

  it('still reports null for a non-2xx session check', async () => {
    const provider = withSession(buildProvider());
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 401,
        json: vi.fn().mockResolvedValue({ error: 'expired' }),
      })
    );

    const user = await provider.getUser();

    expect(user).toBeNull();
  });

  it.each([429, 503])(
    'throws rather than reporting logged-out when the session check answers %i',
    async (status) => {
      const provider = withSession(buildProvider());
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({ status, json: vi.fn() })
      );

      const outcome = await settle(provider.getUser());

      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(isFetchFailedError(outcome.error)).toBe(true);
      }
    }
  );

  it('throws rather than reporting logged-out when the answer cannot be read', async () => {
    const provider = withSession(buildProvider());
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        status: 200,
        json: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
      })
    );

    const outcome = await settle(provider.getUser());

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isFetchFailedError(outcome.error)).toBe(true);
    }
  });

  it('throws when the token source reports the session check unavailable', async () => {
    const provider = buildProvider();
    provider.getToken = vi
      .fn()
      .mockRejectedValue(new SessionCheckUnavailableError());

    const outcome = await settle(provider.getUser());

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBeInstanceOf(SessionCheckUnavailableError);
    }
  });

  it.each([401, 403])(
    'still reports null for a %i whose body cannot be read',
    async (status) => {
      const provider = withSession(buildProvider());
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          status,
          json: vi
            .fn()
            .mockRejectedValue(new SyntaxError('Unexpected token <')),
        })
      );

      expect(await provider.getUser()).toBeNull();
    }
  );
});

const TOKEN_URL = 'https://identity.example.com/oauth/token';

const jwtExpiringIn = (seconds: number) =>
  makeJwt({
    exp: Math.floor(Date.now() / 1000) + seconds,
    client_id: 'client-id',
  });

type FakeAnswer = {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
  html?: string;
};

const answer = ({ status, body, headers = {}, html }: FakeAnswer) => ({
  status,
  headers: new Headers(headers),
  json: vi.fn(async () => (html === undefined ? body : JSON.parse(html))),
});

const deferred = <T>() => {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};

const refreshTokenSent = (init: RequestInit) =>
  new URLSearchParams(String(init.body)).get('refresh_token');

const tokenCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([url]) => url === TOKEN_URL);

// Models WorkOS rotation with no grace period: each refresh token works once.
const rotatingIdentity = (firstRefreshToken: string) => {
  const live = new Set([firstRefreshToken]);
  let generation = 0;
  return vi.fn(async (url: string, init: RequestInit) => {
    if (url === TOKEN_URL) {
      const sent = refreshTokenSent(init);
      if (!live.delete(sent)) {
        return answer({
          status: 401,
          body: { message: 'failed to refresh token' },
        });
      }
      generation += 1;
      const next = `refresh-${generation}`;
      live.add(next);
      return answer({
        status: 200,
        body: { access_token: jwtExpiringIn(300), refresh_token: next },
      });
    }
    if (url.endsWith('/currentUser')) {
      return answer({ status: 200, body: { id: 'user-1' } });
    }
    return answer({ status: 200, body: {} });
  });
};

// Holds every token request open until the test answers it.
const heldIdentity = () => {
  const pending: { init: RequestInit; respond: (a: FakeAnswer) => void }[] = [];
  const fetchMock = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise((resolve) => {
        pending.push({ init, respond: (a) => resolve(answer(a)) });
      })
  );
  return { fetchMock, pending };
};

// Never answers; rejects with an AbortError when the request is aborted.
const hangUntilAborted = (_url: string, init: RequestInit) =>
  new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () =>
      reject(new DOMException('The operation was aborted.', 'AbortError'))
    );
  });

const seedTokens = (
  provider: TinaCloudAuthProvider,
  accessToken: string,
  refreshToken = 'refresh-0'
) => {
  provider.setToken({
    access_token: accessToken,
    id_token: undefined,
    refresh_token: refreshToken,
  });
};

const readLocalStorage = () =>
  JSON.parse(localStorage.getItem('tinacms-auth') || 'null');

const settleError = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error) => error
  );

const settle = <T>(promise: Promise<T>) =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error })
  );

describe('TinaCloudAuthProvider shared refresh', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it.each(['MEMORY', 'LOCAL_STORAGE'] as const)(
    'refreshes once when two callers need a refresh at the same time (%s)',
    async (storage) => {
      const provider = buildProvider(storage);
      seedTokens(provider, jwtExpiringIn(60));
      const fetchMock = rotatingIdentity('refresh-0');
      vi.stubGlobal('fetch', fetchMock);

      const [first, second] = await Promise.all([
        provider.getToken(),
        provider.getToken(),
      ]);

      expect(tokenCalls(fetchMock)).toHaveLength(1);
      expect(first).toEqual(second);
      expect(first.refresh_token).toBe('refresh-1');
      const stored = storage === 'MEMORY' ? provider.token : readLocalStorage();
      expect(stored.refresh_token).toBe('refresh-1');
    }
  );

  it('signs nobody out when the session check, a tokened fetch and getToken race', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(60));
    const fetchMock = rotatingIdentity('refresh-0');
    vi.stubGlobal('fetch', fetchMock);

    const [user, res, token] = await Promise.all([
      provider.getUser(),
      provider.fetchWithToken('https://content.example.com/x', {}),
      provider.getToken(),
    ]);

    expect(user).toEqual({ id: 'user-1' });
    expect(res.status).toBe(200);
    expect(token.refresh_token).toBe('refresh-1');
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(readLocalStorage().refresh_token).toBe('refresh-1');
  });

  it('rejects every waiter when the shared refresh is refused and frees the slot', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(60));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ status: 401, body: {} }))
      .mockResolvedValueOnce(
        answer({
          status: 200,
          body: { access_token: jwtExpiringIn(300), refresh_token: 'r-new' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const results = await Promise.all([
      settle(provider.getToken()),
      settle(provider.getToken()),
    ]);

    expect(results.map((r) => r.ok)).toEqual([false, false]);
    for (const r of results) {
      if (!r.ok) {
        expect(r.error.message).toBe('Unable to refresh auth tokens');
      }
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);

    seedTokens(provider, jwtExpiringIn(60), 'refresh-other');
    const token = await provider.getToken();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(refreshTokenSent(fetchMock.mock.calls[1][1])).toBe('refresh-other');
    expect(token.refresh_token).toBe('r-new');
  });

  it('does not refresh again for a call that arrives after the refresh settled', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(60));
    const fetchMock = rotatingIdentity('refresh-0');
    vi.stubGlobal('fetch', fetchMock);

    const first = await provider.getToken();
    const second = await provider.getToken();

    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(second).toEqual(first);
  });

  it('uses the tokens another tab stored when its own refresh is refused', async () => {
    const tabA = buildProvider('LOCAL_STORAGE');
    const tabB = buildProvider('LOCAL_STORAGE');
    seedTokens(tabA, jwtExpiringIn(60));
    const { fetchMock, pending } = heldIdentity();
    vi.stubGlobal('fetch', fetchMock);

    const a = tabA.getToken();
    const b = settle(tabB.getToken());
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    expect(pending.map((p) => refreshTokenSent(p.init))).toEqual([
      'refresh-0',
      'refresh-0',
    ]);

    const rotated = jwtExpiringIn(300);
    pending[0].respond({
      status: 200,
      body: { access_token: rotated, refresh_token: 'refresh-1' },
    });
    await a;
    pending[1].respond({ status: 401, body: {} });
    const result = await b;

    expect(result).toEqual({
      ok: true,
      value: expect.objectContaining({
        access_token: rotated,
        refresh_token: 'refresh-1',
      }),
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(readLocalStorage().refresh_token).toBe('refresh-1');
  });

  it('throws and leaves storage alone when a refresh is refused and storage is unchanged', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(60));
    const before = localStorage.getItem('tinacms-auth');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(answer({ status: 401, body: {} }))
    );

    await expect(provider.getToken()).rejects.toThrow(
      'Unable to refresh auth tokens'
    );
    expect(localStorage.getItem('tinacms-auth')).toBe(before);
  });

  it('does not send a refused refresh token again', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(60));
    const fetchMock = vi
      .fn()
      .mockResolvedValue(answer({ status: 400, body: {} }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(provider.getToken()).rejects.toThrow(
      'Unable to refresh auth tokens'
    );
    await expect(provider.getToken()).rejects.toThrow(
      'Unable to refresh auth tokens'
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the user logged out when logout runs during a refresh', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(60));
    const { fetchMock, pending } = heldIdentity();
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getToken();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    await provider.logout();
    pending[0].respond({
      status: 200,
      body: { access_token: jwtExpiringIn(300), refresh_token: 'refresh-1' },
    });

    expect((await result).access_token).toBeNull();
    expect(readLocalStorage()).toBeNull();
  });

  it('returns the new tokens from getRefreshedToken with CUSTOM storage', async () => {
    let tokens: TokenObject = {
      access_token: jwtExpiringIn(60),
      id_token: null,
      refresh_token: 'refresh-0',
    };
    const provider: TinaCloudAuthProvider = new TinaCloudAuthProvider({
      clientId: 'client-id',
      identityApiUrl: 'https://identity.example.com',
      frontendUrl: 'https://app.example.com',
      tokenStorage: 'CUSTOM',
      getTokenFn: async () => {
        tokens = await provider.getRefreshedToken(tokens);
        return tokens;
      },
    });
    const fetchMock = rotatingIdentity('refresh-0');
    vi.stubGlobal('fetch', fetchMock);

    const token = await provider.getToken();

    expect(token.refresh_token).toBe('refresh-1');
    expect(token.access_token).toEqual(expect.any(String));
    expect(tokenCalls(fetchMock)).toHaveLength(1);
  });

  it('does not overwrite tokens stored by another sign-in during a refresh', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(60));
    const { fetchMock, pending } = heldIdentity();
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getToken();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const otherAccount = {
      access_token: jwtExpiringIn(300),
      id_token: null,
      refresh_token: 'other-account',
    };
    provider.setToken(otherAccount);
    pending[0].respond({
      status: 200,
      body: { access_token: jwtExpiringIn(300), refresh_token: 'refresh-1' },
    });

    expect(await result).toEqual(otherAccount);
    expect(readLocalStorage()).toEqual(otherAccount);
  });
});

describe('TinaCloudAuthProvider transient refresh failures', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  const rotated = () => ({
    status: 200,
    body: { access_token: jwtExpiringIn(300), refresh_token: 'refresh-1' },
  });

  it('retries a 503 once with the same refresh token', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ status: 503, body: {} }))
      .mockResolvedValueOnce(answer(rotated()));
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getToken();
    await vi.advanceTimersByTimeAsync(1000);
    const token = await result;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      fetchMock.mock.calls.map(([, init]) => refreshTokenSent(init))
    ).toEqual(['refresh-0', 'refresh-0']);
    expect(token.refresh_token).toBe('refresh-1');
    expect(readLocalStorage().refresh_token).toBe('refresh-1');
  });

  it('returns the still-valid access token when the refresh is temporarily unavailable', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    const current = jwtExpiringIn(60);
    seedTokens(provider, current);
    const { fetchMock, pending } = heldIdentity();
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getToken();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    pending[0].respond({ status: 503, body: {} });

    expect((await result).access_token).toBe(current);
    expect(readLocalStorage().refresh_token).toBe('refresh-0');

    // a caller arriving while the retry is pending does not wait for it
    expect((await provider.getToken()).access_token).toBe(current);

    await vi.advanceTimersByTimeAsync(1000);
    expect(pending).toHaveLength(2);
    expect(refreshTokenSent(pending[1].init)).toBe('refresh-0');
    pending[1].respond(rotated());
    await vi.waitFor(() =>
      expect(readLocalStorage().refresh_token).toBe('refresh-1')
    );
  });

  it.each([
    ['a persistent 503', () => answer({ status: 503, body: {} })],
    ['a persistent 429', () => answer({ status: 429, body: {} })],
    [
      'a rejected fetch',
      () => Promise.reject(new TypeError('Failed to fetch')),
    ],
  ])(
    'throws TokenRefreshUnavailableError after a second transient failure with an expired token (%s)',
    async (_label, respond) => {
      const provider = buildProvider('LOCAL_STORAGE');
      seedTokens(provider, jwtExpiringIn(-30));
      const before = localStorage.getItem('tinacms-auth');
      const fetchMock = vi.fn(async () => respond());
      vi.stubGlobal('fetch', fetchMock);

      const result = settle(provider.getToken());
      await vi.advanceTimersByTimeAsync(1000);
      const outcome = await result;

      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(isTokenRefreshUnavailableError(outcome.error)).toBe(true);
        expect(outcome.error.message).toMatch(/^Unable to refresh auth tokens/);
        expect(outcome.error.cause).toBeDefined();
      }
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(localStorage.getItem('tinacms-auth')).toBe(before);
    }
  );

  it('throws TokenRefreshUnavailableError after two aborted attempts with an expired token', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi.fn(hangUntilAborted);
    vi.stubGlobal('fetch', fetchMock);

    const result = settle(provider.getToken());
    await vi.advanceTimersByTimeAsync(11_000);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(13_000);
    const outcome = await result;

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isTokenRefreshUnavailableError(outcome.error)).toBe(true);
      expect(outcome.error.cause.name).toBe('AbortError');
    }
  });

  it('waits for the retry when the access token would expire before the first attempt times out', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    const expiring = jwtExpiringIn(11);
    seedTokens(provider, expiring);
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(hangUntilAborted)
      .mockResolvedValueOnce(answer(rotated()));
    vi.stubGlobal('fetch', fetchMock);

    const result = settle(provider.getToken());
    await vi.advanceTimersByTimeAsync(11_000);
    await vi.advanceTimersByTimeAsync(1000);
    const outcome = await result;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.value.access_token).not.toBe(expiring);
      expect(outcome.value.refresh_token).toBe('refresh-1');
    }
  });

  it('sends the retry within 15 seconds and finishes within 25', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve(
                  answer({
                    status: 503,
                    body: {},
                    headers: { 'Retry-After': '5' },
                  })
                ),
              10_500
            )
          )
      )
      .mockImplementation(hangUntilAborted);
    vi.stubGlobal('fetch', fetchMock);

    let settledAt: number | undefined;
    const start = Date.now();
    const result = settle(provider.getToken()).then((outcome) => {
      settledAt = Date.now() - start;
      return outcome;
    });

    await vi.advanceTimersByTimeAsync(14_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10_000);
    const outcome = await result;

    expect(outcome.ok).toBe(false);
    expect(settledAt).toBeLessThanOrEqual(25_000);
  });

  it('waits one second when Retry-After is missing', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ status: 503, body: {} }))
      .mockResolvedValueOnce(answer(rotated()));
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getToken();
    await vi.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await result;
  });

  it('caps Retry-After at five seconds', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        answer({ status: 503, body: {}, headers: { 'Retry-After': '120' } })
      )
      .mockResolvedValueOnce(answer(rotated()));
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getToken();
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await result;
  });

  it('holds further refreshes during the cool-down', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ status: 503, body: {} }))
      .mockResolvedValueOnce(answer({ status: 503, body: {} }))
      .mockResolvedValueOnce(answer(rotated()));
    vi.stubGlobal('fetch', fetchMock);

    const first = settle(provider.getToken());
    await vi.advanceTimersByTimeAsync(1000);
    expect((await first).ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    expect(
      isTokenRefreshUnavailableError(await settleError(provider.getToken()))
    ).toBe(true);
    await vi.advanceTimersByTimeAsync(1999);
    expect(
      isTokenRefreshUnavailableError(await settleError(provider.getToken()))
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    await vi.advanceTimersByTimeAsync(1);
    const token = await provider.getToken();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(token.refresh_token).toBe('refresh-1');
  });

  it('keeps the back-off cool-down when the answer says Retry-After: 0', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        answer({ status: 503, body: {}, headers: { 'Retry-After': '0' } })
      );
    vi.stubGlobal('fetch', fetchMock);

    const first = settle(provider.getToken());
    await vi.advanceTimersByTimeAsync(0);
    expect((await first).ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const second = settleError(provider.getToken());
    await vi.advanceTimersByTimeAsync(0);
    expect(isTokenRefreshUnavailableError(await second)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('returns the current tokens during the cool-down while the access token is still valid', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    const current = jwtExpiringIn(90);
    seedTokens(provider, current);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(answer({ status: 503, body: {} }));
    vi.stubGlobal('fetch', fetchMock);

    expect((await provider.getToken()).access_token).toBe(current);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    expect((await provider.getToken()).access_token).toBe(current);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([404, 422])(
    'retries a %i with the same refresh token',
    async (status) => {
      const provider = buildProvider('LOCAL_STORAGE');
      seedTokens(provider, jwtExpiringIn(-30));
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(answer({ status, body: {} }))
        .mockResolvedValueOnce(answer(rotated()));
      vi.stubGlobal('fetch', fetchMock);

      const result = provider.getToken();
      await vi.advanceTimersByTimeAsync(1000);

      expect((await result).refresh_token).toBe('refresh-1');
      expect(
        fetchMock.mock.calls.map(([, init]) => refreshTokenSent(init))
      ).toEqual(['refresh-0', 'refresh-0']);
    }
  );

  it.each([400, 401, 403])(
    'refuses on a %i without retrying',
    async (status) => {
      const provider = buildProvider('LOCAL_STORAGE');
      seedTokens(provider, jwtExpiringIn(-30));
      const fetchMock = vi.fn().mockResolvedValue(answer({ status, body: {} }));
      vi.stubGlobal('fetch', fetchMock);

      const outcome = await settle(provider.getToken());
      await expect(provider.getToken()).rejects.toThrow(
        'Unable to refresh auth tokens'
      );

      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(isTokenRefreshUnavailableError(outcome.error)).toBe(false);
      }
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  );

  it('treats an HTML 502 as transient, not a parse error', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        answer({ status: 502, html: '<html>Bad Gateway</html>' })
      )
      .mockResolvedValueOnce(answer(rotated()));
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getToken();
    await vi.advanceTimersByTimeAsync(1000);

    expect((await result).refresh_token).toBe('refresh-1');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not store a 200 without an access token', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    const before = localStorage.getItem('tinacms-auth');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(answer({ status: 200, body: {} }))
    );

    const result = settle(provider.getToken());
    await vi.advanceTimersByTimeAsync(1000);
    const outcome = await result;

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isTokenRefreshUnavailableError(outcome.error)).toBe(true);
    }
    expect(localStorage.getItem('tinacms-auth')).toBe(before);
  });

  const customProvider = (tokens: TokenObject) =>
    new TinaCloudAuthProvider({
      clientId: 'client-id',
      identityApiUrl: 'https://identity.example.com',
      frontendUrl: 'https://app.example.com',
      tokenStorage: 'CUSTOM',
      getTokenFn: async () => tokens,
    });

  it('returns the retry tokens to a still-valid caller with CUSTOM storage', async () => {
    const current: TokenObject = {
      access_token: jwtExpiringIn(60),
      id_token: null,
      refresh_token: 'refresh-0',
    };
    const provider = customProvider(current);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(answer({ status: 503, body: {} }))
      .mockResolvedValueOnce(answer(rotated()));
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getRefreshedToken(current);
    await vi.advanceTimersByTimeAsync(1000);
    const token = await result;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(token.refresh_token).toBe('refresh-1');
    expect(token.access_token).not.toBe(current.access_token);
  });

  it('returns the current tokens to a still-valid caller with CUSTOM storage when both attempts are transient', async () => {
    const current: TokenObject = {
      access_token: jwtExpiringIn(60),
      id_token: null,
      refresh_token: 'refresh-0',
    };
    const provider = customProvider(current);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(answer({ status: 503, body: {} }));
    vi.stubGlobal('fetch', fetchMock);

    const result = provider.getRefreshedToken(current);
    await vi.advanceTimersByTimeAsync(1000);

    expect(await result).toEqual(current);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('still throws a refusal to a still-valid caller with CUSTOM storage', async () => {
    const current: TokenObject = {
      access_token: jwtExpiringIn(60),
      id_token: null,
      refresh_token: 'refresh-0',
    };
    const provider = customProvider(current);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(answer({ status: 401, body: {} }))
    );

    const outcome = await settle(provider.getRefreshedToken(current));

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isTokenRefreshUnavailableError(outcome.error)).toBe(false);
    }
  });

  it.each(['MEMORY', 'LOCAL_STORAGE'] as const)(
    'returns logged-out tokens to a still-valid caller after a sign-out during a transient attempt (%s)',
    async (storage) => {
      const provider = buildProvider(storage);
      seedTokens(provider, jwtExpiringIn(60));
      const { fetchMock, pending } = heldIdentity();
      vi.stubGlobal('fetch', fetchMock);

      const result = provider.getToken();
      await vi.waitFor(() => expect(pending).toHaveLength(1));
      await provider.logout();
      pending[0].respond({ status: 503, body: {} });

      expect((await result).access_token).toBeNull();
    }
  );

  it.each([
    ['due', 60],
    ['inside the still-valid margin', 10],
  ])(
    'returns the current tokens without a request when the token is %s and has no refresh token',
    async (_label, seconds) => {
      const current: TokenObject = {
        access_token: jwtExpiringIn(seconds),
        id_token: null,
        refresh_token: undefined,
      };
      const provider = customProvider(current);
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);

      expect(await provider.getRefreshedToken(current)).toEqual(current);
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('throws without a request when an expired token has no refresh token', async () => {
    const current: TokenObject = {
      access_token: jwtExpiringIn(-30),
      id_token: null,
      refresh_token: undefined,
    };
    const provider = customProvider(current);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(provider.getRefreshedToken(current)).rejects.toThrow(
      'Unable to refresh auth tokens: missing refresh_token'
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('getUser rejects instead of reporting logged out when the refresh is unavailable', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    seedTokens(provider, jwtExpiringIn(-30));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(answer({ status: 503, body: {} }))
    );

    const result = settle(provider.getUser());
    await vi.advanceTimersByTimeAsync(1000);
    const outcome = await result;

    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(isTokenRefreshUnavailableError(outcome.error)).toBe(true);
    }
  });
});

describe('TinaCloudAuthProvider silent sign-in', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it('redirects once per tab with prompt=none, then skips', async () => {
    const provider = buildProvider('LOCAL_STORAGE');
    expect(await provider.authenticateSilently()).toBe(AUTH_REDIRECTING);
    expect(
      sessionStorage.getItem(SILENT_ATTEMPT_KEY_PREFIX + 'client-id')
    ).toBe('1');
    expect(await buildProvider('LOCAL_STORAGE').authenticateSilently()).toBe(
      null
    );
  });

  it('records a logout for every storage mode and skips afterwards', async () => {
    for (const mode of ['MEMORY', 'LOCAL_STORAGE'] as const) {
      localStorage.clear();
      sessionStorage.clear();
      const provider = buildProvider(mode);
      await provider.logout();
      expect(localStorage.getItem(LOGGED_OUT_KEY_PREFIX + 'client-id')).toBe(
        '1'
      );
      expect(await provider.authenticateSilently()).toBe(null);
    }
  });

  it('a normal authenticate clears the logout marker', async () => {
    const provider = buildProvider();
    await provider.logout();
    await provider.authenticate();
    expect(
      localStorage.getItem(LOGGED_OUT_KEY_PREFIX + 'client-id')
    ).toBeNull();
  });
});
