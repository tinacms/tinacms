import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const loaded = vi.fn();
const init = vi.fn();
const capture = vi.fn();

const loadProvider = () => import('./posthogProvider');

describe('initializePostHog', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.doMock('posthog-js', () => {
      loaded();
      return { default: { init, capture, identify: vi.fn(), reset: vi.fn() } };
    });
    loaded.mockClear();
    init.mockClear();
    capture.mockClear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ api_key: 'key', host: 'https://example.test' }),
      }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('never loads posthog-js when telemetry is disabled', async () => {
    const { initializePostHog, captureEvent } = await loadProvider();

    expect(await initializePostHog('disabled')).toBeNull();
    captureEvent('event');

    expect(loaded).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('loads and initializes posthog-js in anonymous mode', async () => {
    const { initializePostHog, captureEvent } = await loadProvider();

    const client = await initializePostHog('anonymous');
    captureEvent('event', { a: 1 });

    expect(client).not.toBeNull();
    expect(loaded).toHaveBeenCalledTimes(1);
    expect(init).toHaveBeenCalledWith(
      'key',
      expect.objectContaining({ api_host: 'https://example.test' })
    );
    expect(capture).toHaveBeenCalledWith('event', {
      a: 1,
      system: 'tinacms/tinacms',
    });
  });

  it('does not load posthog-js when there is no API key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    );
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { initializePostHog } = await loadProvider();

    expect(await initializePostHog('anonymous')).toBeNull();
    expect(loaded).not.toHaveBeenCalled();
  });
});
