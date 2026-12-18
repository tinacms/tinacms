import {
  type MockInstance,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import fetchPostHogConfig from './fetchPostHogConfig';

describe('fetchPostHogConfig', () => {
  const realFetch = globalThis.fetch;
  let warnSpy: MockInstance;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    warnSpy.mockRestore();
  });

  it('returns api_key + host on a 200 JSON response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ api_key: 'phc_test', host: 'https://eu.example' }),
    }) as unknown as typeof fetch;

    expect(await fetchPostHogConfig('https://x')).toEqual({
      POSTHOG_API_KEY: 'phc_test',
      POSTHOG_ENDPOINT: 'https://eu.example',
    });
  });

  it('returns {} on a non-2xx response', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      statusText: 'Bad Gateway',
      json: async () => ({}),
    }) as unknown as typeof fetch;

    expect(await fetchPostHogConfig('https://x')).toEqual({});
  });

  it('returns {} on a network error', async () => {
    globalThis.fetch = vi
      .fn()
      .mockRejectedValue(new Error('ENOTFOUND')) as unknown as typeof fetch;

    expect(await fetchPostHogConfig('https://x')).toEqual({});
  });

  it('returns {} when JSON parse fails', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => {
        throw new SyntaxError('Unexpected token');
      },
    }) as unknown as typeof fetch;

    expect(await fetchPostHogConfig('https://x')).toEqual({});
  });

  it('passes an AbortSignal to fetch so offline callers do not hang', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ api_key: 'k', host: 'h' }),
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await fetchPostHogConfig('https://x');

    const [, init] = fetchMock.mock.calls[0];
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
