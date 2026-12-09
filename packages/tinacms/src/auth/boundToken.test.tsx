import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { render, renderHook, screen } from '@testing-library/react';
import { TinaCMS } from '@tinacms/toolkit';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TinaCloudAuthProvider } from '../internalClient/authProvider';
import { AUTH_TOKEN_KEY, PKCE_STORAGE_KEY } from './authenticate';
import { createProof, deleteKeyPair, loadKeyPair } from './boundKey';
import { TinaCloudProvider } from './TinaCloudProvider';
import { useTinaAuthRedirect } from './useTinaAuthRedirect';

// happy-dom has no IndexedDB: a minimal stand-in covering what boundKey uses.
const fakeIndexedDB = () => {
  const databases = new Map<string, Map<string, Map<unknown, unknown>>>();
  const later = (fn: () => void) => setTimeout(fn, 0);
  return {
    open(name: string) {
      const request: any = {};
      later(() => {
        let stores = databases.get(name);
        const isNew = !stores;
        if (!stores) {
          stores = new Map();
          databases.set(name, stores);
        }
        request.result = {
          createObjectStore: (store: string) => stores.set(store, new Map()),
          close: () => {},
          transaction: (storeName: string) => {
            const tx: any = {};
            let pending = 0;
            const op = (run: () => unknown) => {
              const r: any = {};
              pending += 1;
              later(() => {
                r.result = run();
                r.onsuccess?.();
                pending -= 1;
                later(() => pending === 0 && tx.oncomplete?.());
              });
              return r;
            };
            tx.objectStore = () => {
              const records = stores.get(storeName);
              return {
                get: (key: unknown) => op(() => records.get(key)),
                put: (value: unknown, key: unknown) =>
                  op(() => records.set(key, value) && key),
                delete: (key: unknown) => op(() => records.delete(key)),
              };
            };
            return tx;
          },
        };
        if (isNew) {
          request.onupgradeneeded?.();
        }
        request.onsuccess?.();
      });
      return request;
    },
  };
};

const CLIENT_ID = 'client-id';
const IDENTITY = 'https://identity.example.com';
const TOKEN_URL = `${IDENTITY}/oauth/token`;

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

const proofParts = (proof: string) => {
  const [header, payload, signature] = proof.split('.');
  return {
    header: decode(header),
    payload: decode(payload),
    signature: Buffer.from(signature, 'base64url'),
    signingInput: `${header}.${payload}`,
  };
};

// RFC 7638 thumbprint, built from the canonical JSON the contract spells out.
const thumbprint = (jwk: { x: string; y: string }) =>
  createHash('sha256')
    .update(`{"crv":"P-256","kty":"EC","x":"${jwk.x}","y":"${jwk.y}"}`)
    .digest('base64url');

const jwtExpiringIn = (seconds: number) =>
  `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds })
  ).toString('base64url')}.sig`;

type FakeAnswer = { status: number; body?: unknown };
const answer = ({ status, body = {} }: FakeAnswer) => ({
  status,
  ok: status >= 200 && status < 300,
  headers: new Headers(),
  json: vi.fn(async () => body),
});

const sentParams = (init: RequestInit) =>
  new URLSearchParams(String(init.body));

const tokenCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([url]) => url === TOKEN_URL);

const proofNonce = (init: RequestInit) =>
  proofParts(sentParams(init).get('dpop')).payload.nonce;

const readStorage = () =>
  JSON.parse(localStorage.getItem(AUTH_TOKEN_KEY) || 'null');

const storeBound = (refreshToken: string, nonce = 'tcn1.stored') =>
  localStorage.setItem(
    AUTH_TOKEN_KEY,
    JSON.stringify({ refresh_token: refreshToken, dpop_nonce: nonce })
  );

const buildProvider = () =>
  new TinaCloudAuthProvider({
    clientId: CLIENT_ID,
    identityApiUrl: IDENTITY,
    frontendUrl: 'https://app.example.com',
    tokenStorage: 'LOCAL_STORAGE',
  });

// Models identity over WorkOS rotation: each bound token refreshes once.
const boundIdentity = (first: string, accessLifetime = 3600) => {
  const live = new Set([first]);
  let generation = 0;
  return vi.fn(async (url: string, init: RequestInit) => {
    if (url === TOKEN_URL) {
      const params = sentParams(init);
      if (!params.get('dpop') || !live.delete(params.get('refresh_token'))) {
        return answer({
          status: 401,
          body: { message: 'failed to refresh token' },
        });
      }
      generation += 1;
      const next = `tcr1.bound-${generation}`;
      live.add(next);
      return answer({
        status: 200,
        body: {
          access_token: jwtExpiringIn(accessLifetime),
          refresh_token: next,
          dpop_nonce: `tcn1.nonce-${generation}`,
        },
      });
    }
    if (url.endsWith('/currentUser')) {
      return answer({ status: 200, body: { id: 'user-1' } });
    }
    return answer({ status: 200, body: {} });
  });
};

beforeEach(() => {
  localStorage.clear();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('bound key', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
  });

  it('signs a proof that verifies with the jwk in its own header', async () => {
    const keyPair = await loadKeyPair(CLIENT_ID, true);
    const proof = await createProof(keyPair, TOKEN_URL, 'tcn1.n');
    const { header, payload, signature, signingInput } = proofParts(proof);

    expect(Object.keys(header)).toEqual(['typ', 'alg', 'jwk']);
    expect(header.typ).toBe('dpop+jwt');
    expect(header.alg).toBe('ES256');
    expect(Object.keys(header.jwk)).toEqual(['kty', 'crv', 'x', 'y']);
    expect(header.jwk).toMatchObject({ kty: 'EC', crv: 'P-256' });
    expect(Object.keys(payload)).toEqual(['htm', 'htu', 'iat', 'jti', 'nonce']);
    expect(payload).toMatchObject({
      htm: 'POST',
      htu: TOKEN_URL,
      nonce: 'tcn1.n',
    });
    expect(Number.isInteger(payload.iat)).toBe(true);
    expect(payload.jti).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(signature).toHaveLength(64);

    const publicKey = await crypto.subtle.importKey(
      'jwk',
      header.jwk,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify']
    );
    await expect(
      crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        publicKey,
        signature,
        new TextEncoder().encode(signingInput)
      )
    ).resolves.toBe(true);
    await expect(
      crypto.subtle.exportKey('jwk', keyPair.privateKey)
    ).rejects.toThrow();
  });

  it('omits the nonce when none is known and keeps one thumbprint per key', async () => {
    const keyPair = await loadKeyPair(CLIENT_ID, true);
    const first = proofParts(await createProof(keyPair, TOKEN_URL));
    const second = proofParts(await createProof(keyPair, TOKEN_URL));

    expect('nonce' in first.payload).toBe(false);
    expect(first.payload.jti).not.toBe(second.payload.jti);
    const raw = new Uint8Array(
      await crypto.subtle.exportKey('raw', keyPair.publicKey)
    );
    const fromPoint = thumbprint({
      x: Buffer.from(raw.slice(1, 33)).toString('base64url'),
      y: Buffer.from(raw.slice(33, 65)).toString('base64url'),
    });
    expect(thumbprint(first.header.jwk)).toBe(fromPoint);
    expect(thumbprint(second.header.jwk)).toBe(fromPoint);
  });

  it('reuses the stored key, never creates one when asked only to load, and deletes it', async () => {
    expect(await loadKeyPair(CLIENT_ID, false)).toBeNull();
    const created = await loadKeyPair(CLIENT_ID, true);
    expect(await loadKeyPair(CLIENT_ID, true)).toBe(created);
    expect(await loadKeyPair(CLIENT_ID, false)).toBe(created);

    await deleteKeyPair(CLIENT_ID);

    expect(await loadKeyPair(CLIENT_ID, false)).toBeNull();
  });

  it('has no key without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await loadKeyPair(CLIENT_ID, true)).toBeNull();
  });

  it.skipIf(!process.env.BOUND_TOKEN_FIXTURE_OUT)(
    'writes a cross-language proof fixture',
    async () => {
      const htu = 'https://identity.example/oauth/token';
      const keyPair = await loadKeyPair(CLIENT_ID, true);
      const proof = await createProof(keyPair, htu);
      writeFileSync(
        process.env.BOUND_TOKEN_FIXTURE_OUT,
        JSON.stringify({
          proof,
          jkt: thumbprint(proofParts(proof).header.jwk),
          htu,
          nonce_free: true,
        })
      );
    }
  );
});

describe('sign-in code exchange with a bound token', () => {
  const STATE = 'state';
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    vi.spyOn(window.location, 'reload').mockImplementation(() => {});
    localStorage.setItem(
      PKCE_STORAGE_KEY,
      JSON.stringify({
        code_verifier: 'verifier',
        state: STATE,
        client_id: CLIENT_ID,
        identity_api_url: IDENTITY,
      })
    );
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  const signIn = () =>
    renderHook(() =>
      useTinaAuthRedirect({ code: 'code', state: STATE, error: null })
    );

  it('sends a proof, retries once with the nonce and stores only the bound token and nonce', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    fetchMock
      .mockResolvedValueOnce(
        answer({
          status: 400,
          body: { error: 'use_dpop_nonce', dpop_nonce: 'tcn1.first' },
        })
      )
      .mockResolvedValueOnce(
        answer({
          status: 200,
          body: {
            access_token: jwtExpiringIn(3600),
            refresh_token: 'tcr1.signed-in',
            dpop_nonce: 'tcn1.second',
          },
        })
      );

    signIn();

    await vi.waitFor(() => expect(window.location.reload).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init);
    expect(sentParams(first).get('code')).toBe('code');
    expect(sentParams(first).get('dpop')).toBeTruthy();
    expect('nonce' in proofParts(sentParams(first).get('dpop')).payload).toBe(
      false
    );
    expect(proofNonce(second)).toBe('tcn1.first');
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(
      JSON.stringify({
        refresh_token: 'tcr1.signed-in',
        dpop_nonce: 'tcn1.second',
      })
    );
    expect(await loadKeyPair(CLIENT_ID, false)).not.toBeNull();
  });

  it('stores both tokens as before when identity does not bind the token', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    fetchMock.mockResolvedValueOnce(
      answer({
        status: 200,
        body: { access_token: 'access', refresh_token: 'raw-refresh' },
      })
    );

    signIn();

    await vi.waitFor(() => expect(window.location.reload).toHaveBeenCalled());
    expect(sentParams(fetchMock.mock.calls[0][1]).get('dpop')).toBeTruthy();
    expect(readStorage()).toEqual({
      access_token: 'access',
      refresh_token: 'raw-refresh',
    });
  });

  it('sends no proof without IndexedDB', async () => {
    fetchMock.mockResolvedValueOnce(
      answer({
        status: 200,
        body: { access_token: 'access', refresh_token: 'raw-refresh' },
      })
    );

    signIn();

    await vi.waitFor(() => expect(window.location.reload).toHaveBeenCalled());
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
  });
});

const renderEditor = (authProvider: TinaCloudAuthProvider) => {
  const client = {
    authProvider,
    isLocalMode: false,
    schema: { config: { config: {} } },
    setBranch: vi.fn(),
    getProject: vi.fn().mockResolvedValue({ features: [] }),
  };
  const cms = new TinaCMS({ enabled: false });
  cms.registerApi('tina', client);
  render(
    <TinaCloudProvider
      cms={cms}
      schema={{ config: {} } as any}
      staticMedia={[] as any}
      clientId={CLIENT_ID}
    >
      <p>editor content</p>
    </TinaCloudProvider>
  );
};

describe('TinaCloudAuthProvider with a bound token', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
  });

  it('gets an access token with one refresh after a reload and shows the editor', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0', 'tcn1.from-sign-in');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const href = window.location.href;

    renderEditor(buildProvider());

    expect(await screen.findByText('editor content')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(proofNonce(tokenCalls(fetchMock)[0][1])).toBe('tcn1.from-sign-in');
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(
      JSON.stringify(
        { refresh_token: 'tcr1.bound-1', dpop_nonce: 'tcn1.nonce-1' },
        null,
        2
      )
    );
    expect(window.location.href).toBe(href);
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes('/v2/auth/'))
    ).toBe(false);
  });

  it('sends one refresh for many concurrent callers', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const tokens = await Promise.all(
      Array.from({ length: 5 }, () => provider.getToken())
    );

    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(new Set(tokens.map((t) => t.access_token)).size).toBe(1);
    expect(tokens[0].access_token).toBeTruthy();
  });

  it('refreshes again near expiry with the stored nonce', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0', 60);
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    await provider.getToken();
    const token = await provider.getToken();

    const calls = tokenCalls(fetchMock);
    expect(calls).toHaveLength(2);
    expect(sentParams(calls[1][1]).get('refresh_token')).toBe('tcr1.bound-1');
    expect(proofNonce(calls[1][1])).toBe('tcn1.nonce-1');
    expect(token.refresh_token).toBe('tcr1.bound-2');
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-2',
      dpop_nonce: 'tcn1.nonce-2',
    });
  });

  it('retries once on use_dpop_nonce without treating it as refused or unavailable', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0', 'tcn1.expired');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        answer({
          status: 400,
          body: { error: 'use_dpop_nonce', dpop_nonce: 'tcn1.fresh' },
        })
      )
      .mockResolvedValueOnce(
        answer({
          status: 200,
          body: {
            access_token: jwtExpiringIn(3600),
            refresh_token: 'tcr1.bound-1',
            dpop_nonce: 'tcn1.next',
          },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(proofNonce(fetchMock.mock.calls[0][1])).toBe('tcn1.expired');
    expect(proofNonce(fetchMock.mock.calls[1][1])).toBe('tcn1.fresh');
    expect(token.access_token).toBeTruthy();
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.next',
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('treats use_dpop_nonce twice in a row as unavailable, not a sign-out', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0');
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = vi.fn().mockResolvedValue(
      answer({
        status: 400,
        body: { error: 'use_dpop_nonce', dpop_nonce: 'tcn1.again' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const error = await buildProvider()
      .getToken()
      .catch((e) => e);

    expect(error.name).toBe('TokenRefreshUnavailableError');
    // two attempts (part 1 retries a transient failure once), each retried once for the nonce
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);
  });

  it('upgrades a stored raw refresh token straight away on load', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(3600),
        refresh_token: 'raw-0',
      })
    );
    const fetchMock = vi.fn().mockResolvedValue(
      answer({
        status: 200,
        body: {
          access_token: jwtExpiringIn(3600),
          refresh_token: 'tcr1.bound-1',
          dpop_nonce: 'tcn1.nonce-1',
        },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const token = await provider.getToken();
    await provider.getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const sent = sentParams(fetchMock.mock.calls[0][1]);
    expect(sent.get('refresh_token')).toBe('raw-0');
    expect(sent.get('dpop')).toBeTruthy();
    expect(token.refresh_token).toBe('tcr1.bound-1');
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.nonce-1',
    });
  });

  it('stores both tokens as before when identity is too old to bind', async () => {
    const stillValid = jwtExpiringIn(3600);
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({ access_token: stillValid, refresh_token: 'raw-0' })
    );
    const refreshed = jwtExpiringIn(3600);
    const fetchMock = vi.fn().mockResolvedValue(
      answer({
        status: 200,
        body: { access_token: refreshed, refresh_token: 'raw-1' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await buildProvider().getToken();

    expect(sentParams(fetchMock.mock.calls[0][1]).get('dpop')).toBeTruthy();
    expect(readStorage()).toEqual({
      access_token: refreshed,
      refresh_token: 'raw-1',
    });
  });

  it('sends no proof and does not upgrade without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(60),
        refresh_token: 'raw-0',
      })
    );
    const refreshed = jwtExpiringIn(3600);
    const fetchMock = vi.fn().mockResolvedValue(
      answer({
        status: 200,
        body: { access_token: refreshed, refresh_token: 'raw-1' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    await provider.getToken();
    await provider.getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(readStorage()).toEqual({
      access_token: refreshed,
      refresh_token: 'raw-1',
    });
  });

  it('does not upgrade a Cognito session', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(3600),
        id_token: jwtExpiringIn(3600),
        refresh_token: 'raw-0',
      })
    );
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await buildProvider().getToken();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await loadKeyPair(CLIENT_ID, false)).toBeNull();
  });

  it('removes the stored token and the key on logout', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0');
    vi.stubGlobal('fetch', boundIdentity('tcr1.bound-0'));
    const provider = buildProvider();
    await provider.getToken();

    await provider.logout();

    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(await loadKeyPair(CLIENT_ID, false)).toBeNull();
    expect((await provider.getToken()).access_token).toBeNull();
  });

  it('clears a bound token whose key is gone and shows the Log in modal', async () => {
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);

    renderEditor(buildProvider());

    expect(
      await screen.findByRole('button', { name: 'Log in' }, { timeout: 2000 })
    ).toBeTruthy();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(tokenCalls(fetchMock)).toHaveLength(0);
    expect(screen.queryByText('editor content')).toBeNull();
  });

  it('keeps two tabs signed in while the stored bound token keeps changing', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0', 60);
    vi.stubGlobal('fetch', fetchMock);
    const tabA = buildProvider();
    const tabB = buildProvider();

    for (let round = 0; round < 3; round++) {
      for (const tab of [tabA, tabB]) {
        const token = await tab.getToken();
        expect(token.access_token).toBeTruthy();
        expect(await tab.getUser()).toEqual({ id: 'user-1' });
      }
    }

    expect(console.error).not.toHaveBeenCalled();
    expect(readStorage().refresh_token).toMatch(/^tcr1\./);
    expect(readStorage().access_token).toBeUndefined();
  });

  it('keeps its own access token when another tab has rotated the stored token', async () => {
    await loadKeyPair(CLIENT_ID, true);
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const tabA = buildProvider();
    const tabB = buildProvider();

    const fromA = await tabA.getToken();
    await tabB.getToken();
    const againA = await tabA.getToken();

    expect(tokenCalls(fetchMock)).toHaveLength(2);
    expect(againA.access_token).toBe(fromA.access_token);
    expect(readStorage().refresh_token).toBe('tcr1.bound-2');
  });
});
