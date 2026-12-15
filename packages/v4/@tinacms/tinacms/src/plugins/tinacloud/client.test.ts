import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthError } from '../../core/auth/contract';
import { BranchCreateError } from '../../core/branch/contract';
import {
  TINACLOUD_CONTENT_URL,
  TINACLOUD_IDENTITY_URL,
  TinaCloudError,
  createTinaCloudClient,
} from './client';

const client = (token: { value?: string } = { value: 'secret' }) =>
  createTinaCloudClient({ clientId: 'abc', getToken: async () => token.value });

const stubFetch = (...responses: (Response | Error)[]) => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    if (next instanceof Error) throw next;
    return next;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('authedFetch', () => {
  it('sends the token as a bearer header and returns the JSON body', async () => {
    const fetchMock = stubFetch(json({ ok: 1 }));
    expect(
      await client().authedFetch('https://x.test/a', {
        headers: { 'content-type': 'application/json' },
      })
    ).toEqual({ ok: 1 });
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('Authorization')).toBe('Bearer secret');
    expect(headers.get('content-type')).toBe('application/json');
  });

  it.each(['TimeoutError', 'AbortError'])(
    'says the request did not finish when the reply body hits a %s',
    async (name) => {
      stubFetch(
        Object.assign(json({ ok: 1 }), {
          text: () => Promise.reject(new DOMException('slow', name)),
        })
      );
      await expect(
        client().authedFetch('https://x.test/a')
      ).rejects.toMatchObject({
        message: 'The TinaCloud request did not finish.',
        status: undefined,
        timedOut: true,
      });
    }
  );

  describe('with a requestTimeoutMs', () => {
    const stalledBody = (init?: RequestInit) =>
      new Response(
        new ReadableStream({
          start(controller) {
            init?.signal?.addEventListener('abort', () =>
              controller.error(init.signal?.reason)
            );
          },
        })
      );

    it('ends a request whose reply body stalls past the deadline', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (_url: string, init?: RequestInit) => stalledBody(init))
      );
      const deadlined = createTinaCloudClient({
        clientId: 'abc',
        getToken: async () => 'secret',
        requestTimeoutMs: 20,
      });
      await expect(
        deadlined.authedFetch('https://x.test/a')
      ).rejects.toMatchObject({
        message: 'The TinaCloud request did not finish.',
        timedOut: true,
      });
    });

    it('keeps the caller signal alongside the deadline', async () => {
      const fetchMock = stubFetch(json({ ok: 1 }));
      const caller = new AbortController();
      const deadlined = createTinaCloudClient({
        clientId: 'abc',
        getToken: async () => 'secret',
        requestTimeoutMs: 60_000,
      });
      await deadlined.authedFetch('https://x.test/a', {
        signal: caller.signal,
      });
      const sent = fetchMock.mock.calls[0][1]?.signal;
      expect(sent).toBeDefined();
      expect(sent?.aborted).toBe(false);
      caller.abort();
      expect(sent?.aborted).toBe(true);
    });

    it('sends no signal when none is set', async () => {
      const fetchMock = stubFetch(json({ ok: 1 }));
      await client().authedFetch('https://x.test/a');
      expect(fetchMock.mock.calls[0][1]?.signal).toBeUndefined();
    });
  });

  it('sends X-API-KEY and no Authorization with credential api-key (AC27)', async () => {
    const fetchMock = stubFetch(json({ ok: 1 }));
    const apiKeyClient = createTinaCloudClient({
      clientId: 'abc',
      getToken: () => 'pub',
      credential: 'api-key',
    });
    await apiKeyClient.authedFetch('https://x.test/a', {
      headers: { Authorization: 'Bearer stray' },
    });
    const headers = new Headers(fetchMock.mock.calls[0][1]?.headers);
    expect(headers.get('X-API-KEY')).toBe('pub');
    expect(headers.has('Authorization')).toBe(false);

    stubFetch(json({}));
    await client().authedFetch('https://x.test/a');
    const bearer = new Headers(
      (globalThis.fetch as unknown as typeof fetchMock).mock.calls[0][1]
        ?.headers
    );
    expect(bearer.has('X-API-KEY')).toBe(false);
  });

  it.each(['bearer', 'api-key'] as const)(
    'throws a 401 TinaCloudError and sends nothing without a token (%s)',
    async (credential) => {
      const fetchMock = stubFetch();
      await expect(
        createTinaCloudClient({
          clientId: 'abc',
          getToken: () => undefined,
          credential,
        }).authedFetch('https://x.test/a')
      ).rejects.toMatchObject({ name: 'TinaCloudError', status: 401 });
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it('throws a 401 TinaCloudError without calling fetch when no token is available', async () => {
    const fetchMock = stubFetch();
    await expect(
      client({}).authedFetch('https://x.test/a')
    ).rejects.toMatchObject({ name: 'TinaCloudError', status: 401 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('throws the status and body of a non-2xx response', async () => {
    stubFetch(json({ message: 'expired' }, 401));
    await expect(
      client().authedFetch('https://x.test/a')
    ).rejects.toMatchObject({ status: 401, body: { message: 'expired' } });
  });

  it('keeps a body that is not JSON as text', async () => {
    stubFetch(new Response('<html>bad gateway</html>', { status: 502 }));
    await expect(
      client().authedFetch('https://x.test/a')
    ).rejects.toMatchObject({ status: 502, body: '<html>bad gateway</html>' });
  });

  it('reports a network failure with no status', async () => {
    stubFetch(new TypeError('Failed to fetch'));
    const failure = await client()
      .authedFetch('https://x.test/a')
      .catch((cause: unknown) => cause);
    expect(failure).toBeInstanceOf(TinaCloudError);
    expect(failure).toMatchObject({
      status: undefined,
      message: expect.stringContaining('Failed to fetch'),
    });
  });
});

describe('waitForRequest', () => {
  it('polls the request status every second until it succeeds', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(json({}), json({ error: false }));
    const done = client().waitForRequest('req-1');
    await vi.advanceTimersByTimeAsync(2000);
    await done;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${TINACLOUD_CONTENT_URL}/request-status/abc/req-1`
    );
  });

  it('throws the message of a request that failed', async () => {
    vi.useFakeTimers();
    stubFetch(json({ error: true, message: 'Commit failed' }));
    const done = client().waitForRequest('req-1');
    const assertion = expect(done).rejects.toMatchObject({
      name: 'TinaCloudError',
      message: 'Commit failed',
    });
    await vi.advanceTimersByTimeAsync(1000);
    await assertion;
  });

  it('times out after 30 seconds', async () => {
    vi.useFakeTimers();
    stubFetch(...Array.from({ length: 31 }, () => json({})));
    const done = client().waitForRequest('req-1');
    const assertion = expect(done).rejects.toThrow(/did not finish/);
    await vi.advanceTimersByTimeAsync(31_000);
    await assertion;
  });
});

describe('listBranches', () => {
  it('reads the branches and their protected flag from the content API', async () => {
    const fetchMock = stubFetch(
      json([{ name: 'main', protected: true }, { name: 'feature/news' }])
    );
    expect(await client().listBranches()).toEqual([
      { name: 'main', protected: true, pullRequestUrl: undefined },
      { name: 'feature/news', protected: undefined, pullRequestUrl: undefined },
    ]);
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${TINACLOUD_CONTENT_URL}/github/abc/list_branches`
    );
  });

  it("keeps a branch's pull request URL and treats an empty one as none", async () => {
    stubFetch(
      json([
        {
          name: 'feature/news',
          githubPullRequestUrl: 'https://github.com/acme/site/pull/12',
        },
        { name: 'main', githubPullRequestUrl: '' },
      ])
    );
    expect(await client().listBranches()).toEqual([
      {
        name: 'feature/news',
        protected: undefined,
        pullRequestUrl: 'https://github.com/acme/site/pull/12',
      },
      { name: 'main', protected: undefined, pullRequestUrl: undefined },
    ]);
  });

  it('rejects a list in an unknown shape', async () => {
    stubFetch(json({ branches: [] }));
    await expect(client().listBranches()).rejects.toBeInstanceOf(
      TinaCloudError
    );
  });
});

describe('createBranch', () => {
  const statusUrl = (name: string) =>
    `${TINACLOUD_CONTENT_URL}/db/abc/status/${name}`;
  const fast = () =>
    createTinaCloudClient({
      clientId: 'abc',
      getToken: async () => 'secret',
      indexPollMs: 100,
      indexTimeoutMs: 1000,
    });

  it('posts the base and new branch and takes the made name from the ref', async () => {
    const fetchMock = stubFetch(json({ data: { ref: 'refs/heads/cms/x-1' } }));
    const made = await client().createBranch({ name: 'cms/x', from: 'main' });
    made.ready.catch(() => {});
    expect(made.name).toBe('cms/x-1');
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${TINACLOUD_CONTENT_URL}/github/abc/create_branch`);
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({
      baseBranch: 'main',
      branchName: 'cms/x',
    });
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer secret');
    expect(headers.get('Content-Type')).toBe('application/json');
  });

  it('keeps the requested name when the ref has no refs/heads/ prefix', async () => {
    stubFetch(json({ data: { ref: 'cms/other' } }));
    const made = await client().createBranch({ name: 'cms/y', from: 'main' });
    made.ready.catch(() => {});
    expect(made.name).toBe('cms/y');
  });

  it('polls the requested name when the ref is exactly refs/heads/', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(
      json({ data: { ref: 'refs/heads/' } }),
      json({ status: 'complete' })
    );
    const made = await createTinaCloudClient({
      clientId: 'abc',
      getToken: async () => 'secret',
      indexPollMs: 100,
    }).createBranch({ name: 'cms/y', from: 'main' });
    expect(made.name).toBe('cms/y');
    const done = expect(made.ready).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(500);
    await done;
    expect(String(fetchMock.mock.calls[1]?.[0])).toMatch(/\/status\/cms\/y$/);
  });

  it('falls back to the requested name when the response has no ref', async () => {
    stubFetch(json({}));
    const made = await client().createBranch({ name: 'cms/y', from: 'main' });
    made.ready.catch(() => {});
    expect(made.name).toBe('cms/y');
  });

  it('polls the raw-path status until it is complete', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(
      json({ data: { ref: 'refs/heads/cms/x-1' } }),
      json({ status: 'inprogress' }),
      json({ status: 'complete' })
    );
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    await vi.advanceTimersByTimeAsync(100);
    await made.ready;
    expect(made.name).toBe('cms/x-1');
    expect(fetchMock.mock.calls.slice(1).map(([url]) => url)).toEqual([
      statusUrl('cms/x-1'),
      statusUrl('cms/x-1'),
    ]);
  });

  it('rejects ready when indexing failed', async () => {
    stubFetch(json({}), json({ status: 'failed' }));
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    await expect(made.ready).rejects.toBeInstanceOf(TinaCloudError);
  });

  it('rejects ready on the sixth unknown status in a row, counting a missing one', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(
      json({}),
      json({ status: 'unknown' }),
      json({}),
      json({ status: 'unknown' }),
      json({ status: 'unknown' }),
      json({}),
      json({ status: 'unknown' })
    );
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(made.ready).rejects.toBeInstanceOf(TinaCloudError);
    await vi.advanceTimersByTimeAsync(700);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(7);
  });

  it('resets the unknown count on an inprogress response', async () => {
    vi.useFakeTimers();
    const flaky = Array.from({ length: 10 }, () => [
      json({ message: 'bad gateway' }, 502),
      json({ status: 'inprogress' }),
    ]).flat();
    stubFetch(json({}), ...flaky, json({ status: 'complete' }));
    const made = await createTinaCloudClient({
      clientId: 'abc',
      getToken: async () => 'secret',
      indexPollMs: 100,
      indexTimeoutMs: 100000,
    }).createBranch({ name: 'cms/x', from: 'main' });
    const done = expect(made.ready).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(3000);
    await done;
  });

  it('counts a 404 or a network failure before indexing as one unknown status, not a rejection', async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(
      json({}),
      json({ message: 'not found' }, 404),
      json({ message: 'bad gateway' }, 502),
      json({ status: 'complete' })
    );
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    await vi.advanceTimersByTimeAsync(300);
    await expect(made.ready).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('still rejects ready once enough polls in total fail', async () => {
    vi.useFakeTimers();
    stubFetch(json({}), ...Array.from({ length: 6 }, () => json({}, 404)));
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(made.ready).rejects.toBeInstanceOf(TinaCloudError);
    await vi.advanceTimersByTimeAsync(700);
    await assertion;
  });

  it('rejects ready on a 403 instead of asking again', async () => {
    stubFetch(json({}), json({ message: 'forbidden' }, 403));
    const refused = await fast().createBranch({ name: 'cms/x', from: 'main' });
    await expect(refused.ready).rejects.toMatchObject({ status: 403 });
  });

  it('rejects ready at once when the token read says the session ended', async () => {
    let calls = 0;
    const ended = createTinaCloudClient({
      clientId: 'abc',
      getToken: () => {
        calls += 1;
        if (calls > 1) throw new AuthError('expired');
        return 'secret';
      },
      indexPollMs: 100,
      indexTimeoutMs: 1000,
    });
    stubFetch(json({}));
    const made = await ended.createBranch({ name: 'cms/x', from: 'main' });
    await expect(made.ready).rejects.toBeInstanceOf(AuthError);
  });

  it('keeps the original auth error on other requests when the token read throws', async () => {
    const broken = createTinaCloudClient({
      clientId: 'abc',
      getToken: () => {
        throw new AuthError('expired');
      },
    });
    await expect(broken.listBranches()).rejects.toBeInstanceOf(AuthError);
  });

  it.each([408, 429])(
    'counts a %s while polling as an unknown status',
    async (status) => {
      vi.useFakeTimers();
      stubFetch(
        json({}),
        json({ message: 'slow down' }, status),
        json({ status: 'complete' })
      );
      const made = await createTinaCloudClient({
        clientId: 'abc',
        getToken: async () => 'secret',
        indexPollMs: 100,
        indexTimeoutMs: 5000,
      }).createBranch({ name: 'cms/x', from: 'main' });
      const done = expect(made.ready).resolves.toBeUndefined();
      await vi.advanceTimersByTimeAsync(1000);
      await done;
    }
  );

  it('counts an unreadable token refresh answer as an unknown status', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const flaky = createTinaCloudClient({
      clientId: 'abc',
      getToken: () => {
        calls += 1;
        if (calls === 2) throw new AuthError('invalid-response');
        return 'secret';
      },
      indexPollMs: 100,
      indexTimeoutMs: 5000,
    });
    stubFetch(json({}), json({ status: 'complete' }));
    const made = await flaky.createBranch({ name: 'cms/x', from: 'main' });
    const done = expect(made.ready).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    await done;
  });

  const cutOff = (status: number) =>
    Object.assign(json({ message: 'nope' }, status), {
      text: () => Promise.reject(new TypeError('connection reset')),
    });

  it.each([
    [409, 'exists'],
    [422, 'refused'],
    [401, 'auth'],
    [403, 'forbidden'],
    [503, 'timeout'],
  ])(
    'keeps the reason of a create answered %s whose body is cut off: %s',
    async (status, reason) => {
      stubFetch(cutOff(status));
      await expect(
        client().createBranch({ name: 'cms/x', from: 'main' })
      ).rejects.toMatchObject({ reason });
    }
  );

  it('ends polling at once on a 401 whose body is cut off', async () => {
    vi.useFakeTimers();
    stubFetch(json({}), cutOff(401), json({ status: 'complete' }));
    const made = await createTinaCloudClient({
      clientId: 'abc',
      getToken: async () => 'secret',
      indexPollMs: 100,
      indexTimeoutMs: 5000,
    }).createBranch({ name: 'cms/x', from: 'main' });
    const done = expect(made.ready).rejects.toMatchObject({ status: 401 });
    await vi.advanceTimersByTimeAsync(1000);
    await done;
  });

  it('counts a reply cut off mid-body while polling as an unknown status', async () => {
    vi.useFakeTimers();
    const cut = Object.assign(json({ status: 'inprogress' }), {
      text: () => Promise.reject(new TypeError('connection reset')),
    });
    stubFetch(json({}), cut, json({ status: 'complete' }));
    const made = await createTinaCloudClient({
      clientId: 'abc',
      getToken: async () => 'secret',
      indexPollMs: 100,
      indexTimeoutMs: 5000,
    }).createBranch({ name: 'cms/x', from: 'main' });
    const done = expect(made.ready).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    await done;
  });

  it('counts a dropped token refresh as an unknown status, not a lost session', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const flaky = createTinaCloudClient({
      clientId: 'abc',
      getToken: () => {
        calls += 1;
        if (calls === 2) throw new AuthError('network');
        return 'secret';
      },
      indexPollMs: 100,
      indexTimeoutMs: 5000,
    });
    stubFetch(json({}), json({ status: 'complete' }));
    const made = await flaky.createBranch({ name: 'cms/x', from: 'main' });
    const done = expect(made.ready).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    await done;
  });

  it('counts a token read that throws as an unknown status and keeps polling', async () => {
    vi.useFakeTimers();
    let calls = 0;
    const flaky = createTinaCloudClient({
      clientId: 'abc',
      getToken: () => {
        calls += 1;
        if (calls === 2 || calls === 3)
          throw new TypeError('token store broke');
        return 'secret';
      },
      indexPollMs: 100,
      indexTimeoutMs: 5000,
    });
    stubFetch(json({}), json({ status: 'complete' }));
    const made = await flaky.createBranch({ name: 'cms/x', from: 'main' });
    const done = expect(made.ready).resolves.toBeUndefined();
    await vi.advanceTimersByTimeAsync(1000);
    await done;
  });

  it('rejects ready when a poll is refused as unauthorised', async () => {
    stubFetch(json({}), json({ message: 'expired' }, 401));
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    await expect(made.ready).rejects.toMatchObject({ status: 401 });
  });

  it('rejects ready when indexing outlasts the timeout', async () => {
    vi.useFakeTimers();
    stubFetch(
      json({}),
      ...Array.from({ length: 20 }, () => json({ status: 'inprogress' }))
    );
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(made.ready).rejects.toThrow(/in time/);
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
  });

  it('aborts a status request that never answers at the timeout, with the timeout error', async () => {
    vi.useFakeTimers();
    const signals: (AbortSignal | undefined)[] = [];
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}))
      .mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            signals.push(init?.signal ?? undefined);
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            );
          })
      );
    vi.stubGlobal('fetch', fetchMock);
    const made = await fast().createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(made.ready).rejects.toThrow(/in time/);
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
    expect(signals[0]?.aborted).toBe(true);
  });

  it('does not count the deadline abort as an unknown status', async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json({}))
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({}, 404))
      .mockResolvedValueOnce(json({}, 404))
      .mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            );
          })
      );
    vi.stubGlobal('fetch', fetchMock);
    const made = await createTinaCloudClient({
      clientId: 'abc',
      getToken: async () => 'secret',
      indexPollMs: 100,
      indexTimeoutMs: 1000,
    }).createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(made.ready).rejects.toThrow(/in time/);
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
  });

  it('ends at the timeout when the token read never answers', async () => {
    vi.useFakeTimers();
    let reads = 0;
    stubFetch(json({}));
    const made = await createTinaCloudClient({
      clientId: 'abc',
      getToken: () => {
        reads += 1;
        return reads === 1 ? 'secret' : new Promise<string>(() => {});
      },
      indexPollMs: 100,
      indexTimeoutMs: 1000,
    }).createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(made.ready).rejects.toThrow(/in time/);
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
  });

  it.each([
    [409, 'exists'],
    [422, 'refused'],
    [401, 'auth'],
    [403, 'forbidden'],
  ])(
    'says why a create answered %s was refused: %s',
    async (status, reason) => {
      stubFetch(json({ message: '<html>nope</html>' }, status));
      await expect(
        client().createBranch({ name: 'cms/x', from: 'main' })
      ).rejects.toMatchObject({ reason });
    }
  );

  it('lets other refusals through as they are', async () => {
    stubFetch(json({ message: 'bad request' }, 400));
    await expect(
      client().createBranch({ name: 'cms/x', from: 'main' })
    ).rejects.toMatchObject({ status: 400 });
  });

  it.each([502, 503, 504])(
    'says a create answered %s may still have made the branch',
    async (status) => {
      stubFetch(json({ message: 'gateway' }, status));
      await expect(
        client().createBranch({ name: 'cms/x', from: 'main' })
      ).rejects.toMatchObject({ reason: 'timeout' });
    }
  );

  it('says it may still exist when the connection drops after the request went out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('reset')));
    await expect(
      client().createBranch({ name: 'cms/x', from: 'main' })
    ).rejects.toMatchObject({ reason: 'timeout' });
  });

  it('abandons a create request that never answers, aborts it and rejects', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined | null;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            signal = init?.signal;
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            );
          })
      )
    );
    const pending = createTinaCloudClient({
      clientId: 'abc',
      getToken: async () => 'secret',
      createTimeoutMs: 1000,
    }).createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(pending).rejects.toMatchObject({
      message: expect.stringMatching(/in time/),
      reason: 'timeout',
    });
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
    expect(signal?.aborted).toBe(true);
  });

  it('abandons a create when the token read never answers', async () => {
    vi.useFakeTimers();
    stubFetch();
    const pending = createTinaCloudClient({
      clientId: 'abc',
      getToken: () => new Promise<string>(() => {}),
      createTimeoutMs: 1000,
    }).createBranch({ name: 'cms/x', from: 'main' });
    const assertion = expect(pending).rejects.toMatchObject({
      reason: 'network',
    });
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;
  });

  it('rejects without a request when there is no token', async () => {
    const fetchMock = stubFetch();
    await expect(
      client({}).createBranch({ name: 'cms/x', from: 'main' })
    ).rejects.toMatchObject({ reason: 'auth' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('getProject', () => {
  it('fetches the project once and shares the result', async () => {
    const fetchMock = stubFetch(
      json({ defaultBranch: 'main', mediaBranch: 'main', role: 'admin' })
    );
    const tinaCloud = client();
    const [first, second] = await Promise.all([
      tinaCloud.getProject(),
      tinaCloud.getProject(),
    ]);
    expect(first).toEqual({ defaultBranch: 'main', mediaBranch: 'main' });
    expect(second).toBe(first);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe(
      `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`
    );
  });

  it('retries after a failure', async () => {
    stubFetch(json({}, 500), json({ defaultBranch: 'main' }));
    const tinaCloud = client();
    await expect(tinaCloud.getProject()).rejects.toMatchObject({ status: 500 });
    await expect(tinaCloud.getProject()).resolves.toEqual({
      defaultBranch: 'main',
    });
  });

  it('rejects a project in an unknown format', async () => {
    stubFetch(json({ defaultBranch: 42 }));
    await expect(client().getProject()).rejects.toThrow(/unknown format/);
  });
});
