import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { render, renderHook, screen } from '@testing-library/react';
import { TinaCMS } from '@tinacms/toolkit';
import React from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';
import { TinaCloudAuthProvider } from '../internalClient/authProvider';
import { AUTH_TOKEN_KEY, PKCE_STORAGE_KEY } from './authenticate';
import {
  createProof,
  deleteKeyPair,
  findKeyPair,
  newSigningKey,
  storeKeyPair,
} from './boundKey';
import { TinaCloudProvider } from './TinaCloudProvider';
import {
  LOGIN_FAILED_MESSAGE,
  useTinaAuthRedirect,
} from './useTinaAuthRedirect';

const ACCOUNT_SELECTION_KEY = 'tinacms-auth-select';

// The stand-ins below run on the real clock, so a test can fake the timers of
// the code under test without stalling them.
const realSetTimeout = globalThis.setTimeout;
const later = (fn: () => void) => realSetTimeout(fn, 0);

// happy-dom has no IndexedDB: a minimal stand-in covering what boundKey uses.
// As in a browser, a transaction is active only in the task that created it
// and in its requests' callbacks: a request made after the event loop has
// turned throws, and with nothing pending the transaction commits. An open
// that needs a higher version fires versionchange at the other open
// connections and is blocked until they close. A connection's close() takes
// effect once its live transactions finish; aborting a transaction fails its
// pending requests with an AbortError. Store options (keyPath, autoIncrement)
// are not modelled, so asking for them throws.
// `failOpens` / `abortTransactions` make that many next opens or
// transactions fail, the way a browser's store can fail to be read;
// `failPuts` makes every write fail, like a full disk; `failGetsOf` makes
// every read of that one key fail, like a record that cannot be read back;
// `missGets` makes that many next reads find nothing, like a read that lands
// before another tab's write. `hangOpens` makes that many next opens never
// settle; `holdRequests` keeps requests unanswered until `releaseRequests`;
// `holdCommits` keeps a transaction committing until `releaseCommits`.
// `replaceDatabase` swaps a database for an empty one at the given version,
// with no object stores.
const fakeIndexedDB = () => {
  type Connection = {
    version: number;
    closed: boolean;
    liveTransactions: number;
    onversionchange?: (event: unknown) => void;
  };
  type Database = {
    version: number;
    stores: Map<string, Map<unknown, unknown>>;
    connections: Set<Connection>;
    waiting: Set<() => void>;
  };
  const databases = new Map<string, Database>();
  const emptyDatabase = (version: number): Database => ({
    version,
    stores: new Map(),
    connections: new Set(),
    waiting: new Set(),
  });
  let held: (() => void)[] = [];
  let commits: (() => void)[] = [];
  const control = {
    failOpens: 0,
    abortTransactions: 0,
    failPuts: false,
    failGetsOf: undefined as unknown,
    missGets: 0,
    hangOpens: 0,
    holdRequests: false,
    heldRequests: () => held.length,
    holdCommits: false,
    heldCommits: () => commits.length,
    releaseCommits() {
      control.holdCommits = false;
      const release = commits;
      commits = [];
      for (const fire of release) {
        fire();
      }
    },
    releaseRequests() {
      control.holdRequests = false;
      const release = held;
      held = [];
      for (const fire of release) {
        fire();
      }
    },
    replaceDatabase(version: number, name = 'tinacms-auth') {
      databases.set(name, emptyDatabase(version));
    },
    open(name: string, version?: number) {
      const request: any = {};
      if (control.hangOpens > 0) {
        control.hangOpens -= 1;
        return request;
      }
      later(() => {
        if (control.failOpens > 0) {
          control.failOpens -= 1;
          request.error = new Error('the store could not be opened');
          request.onerror?.();
          return;
        }
        let database = databases.get(name);
        if (database && version !== undefined && version < database.version) {
          request.error = new DOMException(
            'the requested version is lower than the existing one',
            'VersionError'
          );
          request.onerror?.();
          return;
        }
        if (!database) {
          database = emptyDatabase(0);
          databases.set(name, database);
        }
        const db = database;
        const target = version ?? Math.max(db.version, 1);
        const connect = () => {
          const upgrades = target > db.version;
          db.version = target;
          request.result = connection(db, target);
          if (upgrades) {
            request.onupgradeneeded?.();
          }
          request.onsuccess?.();
        };
        if (target > db.version && db.connections.size > 0) {
          for (const other of [...db.connections]) {
            if (other.closed) {
              continue;
            }
            other.onversionchange?.({
              oldVersion: db.version,
              newVersion: target,
            });
          }
          if (db.connections.size > 0) {
            request.onblocked?.();
            const retry = () => {
              if (db.connections.size === 0) {
                db.waiting.delete(retry);
                connect();
              }
            };
            db.waiting.add(retry);
            return;
          }
        }
        connect();
      });
      return request;
    },
  };

  const connection = (database: Database, version: number) => {
    const { stores } = database;
    const finishClose = () => {
      database.connections.delete(conn);
      for (const retry of [...database.waiting]) {
        retry();
      }
    };
    const transactionDone = () => {
      conn.liveTransactions -= 1;
      if (conn.closed && conn.liveTransactions === 0) {
        finishClose();
      }
    };
    const conn: Connection & Record<string, unknown> = {
      version,
      closed: false,
      liveTransactions: 0,
      objectStoreNames: { contains: (store: string) => stores.has(store) },
      createObjectStore: (
        store: string,
        options?: { keyPath?: unknown; autoIncrement?: unknown }
      ) => {
        if (
          options?.keyPath !== undefined ||
          options?.autoIncrement !== undefined
        ) {
          throw new Error('the stand-in does not model store options');
        }
        stores.set(store, new Map());
      },
      close: () => {
        if (conn.closed) {
          return;
        }
        conn.closed = true;
        if (conn.liveTransactions === 0) {
          finishClose();
        }
      },
      transaction: (storeName: string) => {
        if (conn.closed) {
          throw new DOMException(
            'the connection is closed',
            'InvalidStateError'
          );
        }
        if (!stores.has(storeName)) {
          throw new DOMException('no such object store', 'NotFoundError');
        }
        const tx: any = {};
        conn.liveTransactions += 1;
        let pending = 0;
        let active = true;
        let finished = false;
        const unanswered = new Set<any>();
        const failUnanswered = () => {
          for (const request of unanswered) {
            request.error = new DOMException(
              'the transaction was aborted',
              'AbortError'
            );
            request.onerror?.();
          }
          unanswered.clear();
        };
        tx.abort = () => {
          if (finished) {
            throw new DOMException(
              'the transaction is over',
              'InvalidStateError'
            );
          }
          finished = true;
          tx.error = new DOMException(
            'the transaction was aborted',
            'AbortError'
          );
          later(() => {
            failUnanswered();
            tx.onabort?.();
            transactionDone();
          });
        };
        const deactivateLater = () =>
          later(() => {
            active = false;
            if (pending === 0 && !finished) {
              finished = true;
              const complete = () => {
                tx.oncomplete?.();
                transactionDone();
              };
              if (control.holdCommits) {
                commits.push(complete);
              } else {
                complete();
              }
            }
          });
        deactivateLater();
        const aborts = control.abortTransactions > 0;
        if (aborts) {
          control.abortTransactions -= 1;
        }
        const op = (run: () => unknown, fails = aborts) => {
          if (!active || finished) {
            throw new DOMException(
              'the transaction is not active',
              'TransactionInactiveError'
            );
          }
          const r: any = {};
          pending += 1;
          unanswered.add(r);
          const answer = () =>
            later(() => {
              if (finished) {
                return;
              }
              unanswered.delete(r);
              if (fails) {
                finished = true;
                r.error = new Error('the transaction was aborted');
                r.onerror?.();
                failUnanswered();
                tx.error = r.error;
                tx.onabort?.();
                transactionDone();
                return;
              }
              r.result = run();
              pending -= 1;
              active = true;
              r.onsuccess?.();
              deactivateLater();
            });
          if (control.holdRequests) {
            held.push(answer);
          } else {
            answer();
          }
          return r;
        };
        tx.objectStore = () => {
          const records = stores.get(storeName);
          return {
            get: (key: unknown) =>
              op(
                () => {
                  if (control.missGets > 0) {
                    control.missGets -= 1;
                    return undefined;
                  }
                  return records.get(key);
                },
                aborts ||
                  (control.failGetsOf !== undefined &&
                    key === control.failGetsOf)
              ),
            put: (value: unknown, key: unknown) =>
              op(
                () => records.set(key, value) && key,
                aborts || control.failPuts
              ),
            delete: (key: unknown) => op(() => records.delete(key)),
          };
        };
        return tx;
      },
    };
    database.connections.add(conn);
    return conn;
  };

  return control;
};

// In a browser a WebCrypto call settles in a task of its own. Node settles
// some of them within the current task, which would let an await on one
// inside a transaction pass here.
const SUBTLE_METHODS = [
  'generateKey',
  'exportKey',
  'importKey',
  'sign',
  'verify',
] as const;
const settleCryptoInTasks = () => {
  const subtle = crypto.subtle as unknown as Record<
    string,
    (...args: unknown[]) => Promise<unknown>
  >;
  for (const method of SUBTLE_METHODS) {
    const original = subtle[method].bind(crypto.subtle);
    subtle[method] = (...args: unknown[]) =>
      original(...args).then(
        (value) => new Promise((resolve) => later(() => resolve(value))),
        (error) => new Promise((_, reject) => later(() => reject(error)))
      );
  }
};
const restoreCrypto = () => {
  for (const method of SUBTLE_METHODS) {
    delete (crypto.subtle as unknown as Record<string, unknown>)[method];
  }
};

// happy-dom has no Web Locks API: one exclusive lock per name, granted in
// the order it was asked for.
const fakeLocks = () => {
  const queues = new Map<string, Promise<unknown>>();
  const asked = new Map<string, number>();
  type Granted = (lock: { name: string } | null) => unknown;
  return {
    request(
      name: string,
      ...rest: [Granted] | [{ ifAvailable?: boolean }, Granted]
    ) {
      const callback = rest[rest.length - 1] as Granted;
      const options =
        rest.length > 1 ? (rest[0] as { ifAvailable?: boolean }) : {};
      if (options.ifAvailable && asked.get(name)) {
        return Promise.resolve().then(() => callback(null));
      }
      asked.set(name, (asked.get(name) ?? 0) + 1);
      const granted = (queues.get(name) ?? Promise.resolve())
        .then(() => callback({ name }))
        .finally(() => asked.set(name, (asked.get(name) ?? 1) - 1));
      queues.set(
        name,
        granted.catch(() => {})
      );
      return granted;
    },
  };
};

const removeLocks = () => {
  delete (navigator as { locks?: unknown }).locks;
};

// Tests here wait on real timers (the refresh retry sleeps about 1 s). Give
// every wait, and every test, room for a slow machine.
const FLOW = { timeout: 10_000 };
vi.setConfig({ testTimeout: 30_000 });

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

const jwtExpiringIn = (seconds: number, claims: object = {}) =>
  `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + seconds, ...claims })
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

const storeBound = (
  refreshToken: string,
  nonce = 'tcn1.stored',
  sid?: string
) =>
  localStorage.setItem(
    AUTH_TOKEN_KEY,
    JSON.stringify({
      refresh_token: refreshToken,
      dpop_nonce: nonce,
      sid,
      client_id: CLIENT_ID,
    })
  );

const SID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

const buildProvider = () =>
  new TinaCloudAuthProvider({
    clientId: CLIENT_ID,
    identityApiUrl: IDENTITY,
    frontendUrl: 'https://app.example.com',
    tokenStorage: 'LOCAL_STORAGE',
  });

// Models identity over WorkOS rotation: each bound token refreshes once.
const boundIdentity = (first: string | string[], accessLifetime = 3600) => {
  const live = new Set(Array.isArray(first) ? first : [first]);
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
          access_token: jwtExpiringIn(accessLifetime, { gen: generation }),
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
  settleCryptoInTasks();
  Object.defineProperty(navigator, 'locks', {
    value: fakeLocks(),
    configurable: true,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  removeLocks();
  restoreCrypto();
  localStorage.clear();
  sessionStorage.clear();
});

const p256 = (extractable: boolean) =>
  crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    extractable,
    ['sign', 'verify']
  ) as Promise<CryptoKeyPair>;

// a usable key in the project's record, as a bound sign-in leaves it
const storeNewKey = async () => {
  const keyPair = await p256(false);
  await storeKeyPair(CLIENT_ID, keyPair);
  return keyPair;
};

const storedKey = async () => {
  const found = await findKeyPair(CLIENT_ID);
  return typeof found === 'string' ? null : found;
};

describe('bound key', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
  });

  it('signs a proof that verifies with the jwk in its own header', async () => {
    const keyPair = await storeNewKey();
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
    const keyPair = await storeNewKey();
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

  it('finds the stored key, and no key once it is deleted', async () => {
    expect(await storedKey()).toBeNull();
    const stored = await storeNewKey();
    expect(await storedKey()).toBe(stored);

    await deleteKeyPair(CLIENT_ID);

    expect(await storedKey()).toBeNull();
  });

  it('has no key without IndexedDB', async () => {
    vi.stubGlobal('indexedDB', undefined);
    expect(await newSigningKey(CLIENT_ID)).toBeNull();
    expect(await findKeyPair(CLIENT_ID)).toBe('missing');
  });

  it.skipIf(!process.env.BOUND_TOKEN_FIXTURE_OUT)(
    'writes a cross-language proof fixture',
    async () => {
      const htu = 'https://identity.example/oauth/token';
      const keyPair = await storeNewKey();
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

  const signIn = (bindTokens = true) =>
    renderHook(() =>
      useTinaAuthRedirect(
        { code: 'code', state: STATE, error: null },
        true,
        bindTokens
      )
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

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) => init);
    expect(sentParams(first).get('code')).toBe('code');
    expect(sentParams(first).get('dpop')).toBeTruthy();
    expect('nonce' in proofParts(sentParams(first).get('dpop')).payload).toBe(
      false
    );
    expect(proofNonce(second)).toBe('tcn1.first');
    const stored = readStorage();
    expect(Object.keys(stored)).toEqual([
      'refresh_token',
      'dpop_nonce',
      'sid',
      'client_id',
    ]);
    expect(stored).toMatchObject({
      refresh_token: 'tcr1.signed-in',
      dpop_nonce: 'tcn1.second',
      client_id: CLIENT_ID,
    });
    expect(stored.sid).toMatch(SID_PATTERN);
    expect(await storedKey()).not.toBeNull();
  });

  it('stores neither the bound token nor the key while onLogin is pending', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    fetchMock.mockResolvedValueOnce(
      answer({
        status: 200,
        body: {
          access_token: jwtExpiringIn(3600),
          refresh_token: 'tcr1.signed-in',
        },
      })
    );
    let finish!: () => void;
    const onLogin = vi.fn(
      () => new Promise<void>((resolve) => (finish = resolve))
    );

    renderHook(() =>
      useTinaAuthRedirect(
        { code: 'code', state: STATE, error: null, onLogin },
        true,
        true
      )
    );

    await vi.waitFor(() => expect(onLogin).toHaveBeenCalled(), FLOW);
    expect(readStorage()).toBeNull();
    expect(await storedKey()).toBeNull();
    expect(window.location.reload).not.toHaveBeenCalled();

    finish();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(readStorage()).toMatchObject({ refresh_token: 'tcr1.signed-in' });
    expect(await storedKey()).not.toBeNull();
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

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(sentParams(fetchMock.mock.calls[0][1]).get('dpop')).toBeTruthy();
    expect(readStorage()).toEqual({
      access_token: 'access',
      refresh_token: 'raw-refresh',
      bind_checked_at: expect.any(Number),
    });
    // a sign-in that does not end with a bound token keeps no key
    expect(await storedKey()).toBeNull();
  });

  it('signs in without a proof when identity cannot accept the proof', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    fetchMock
      .mockResolvedValueOnce(
        answer({ status: 400, body: { message: 'invalid proof' } })
      )
      .mockResolvedValueOnce(
        answer({
          status: 200,
          body: { access_token: 'access', refresh_token: 'raw-refresh' },
        })
      );

    const { result } = signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) =>
      sentParams(init)
    );
    expect(first.get('dpop')).toBeTruthy();
    expect(second.has('dpop')).toBe(false);
    expect(second.get('code')).toBe('code');
    expect(second.get('code_verifier')).toBe('verifier');
    expect(second.get('client_id')).toBe(CLIENT_ID);
    expect(readStorage()).toEqual({
      access_token: 'access',
      refresh_token: 'raw-refresh',
      bind_checked_at: expect.any(Number),
    });
    expect(result.current.status).not.toBe('failed');
  });

  it('falls back without a proof at most once', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    fetchMock.mockResolvedValue(
      answer({ status: 400, body: { message: 'invalid proof' } })
    );

    const { result } = signIn();

    await vi.waitFor(() => expect(result.current.status).toBe('failed'), FLOW);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
  });

  it('sends no proof without IndexedDB', async () => {
    fetchMock.mockResolvedValueOnce(
      answer({
        status: 200,
        body: { access_token: 'access', refresh_token: 'raw-refresh' },
      })
    );

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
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
  let idb: ReturnType<typeof fakeIndexedDB>;

  beforeEach(() => {
    idb = fakeIndexedDB();
    vi.stubGlobal('indexedDB', idb);
  });

  // moves the clock past a refresh cool-down without waiting for it
  const skipAhead = (ms: number) => {
    const realNow = Date.now.bind(Date);
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + ms);
  };

  it('treats a key store that cannot be opened as unavailable and keeps the stored token', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();
    idb.failOpens = 2;

    const error = await provider.getToken().catch((e) => e);

    expect(error.name).toBe('TokenRefreshUnavailableError');
    expect(idb.failOpens).toBe(0); // read again on the retry
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);

    skipAhead(60_000);
    const token = await provider.getToken();

    expect(token.access_token).toBeTruthy();
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(sentParams(tokenCalls(fetchMock)[0][1]).get('refresh_token')).toBe(
      'tcr1.bound-0'
    );
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.nonce-1',
      sid: 'sid-a',
      client_id: CLIENT_ID,
    });
  });

  it('reads the key again on the retry after an aborted transaction', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    idb.abortTransactions = 1;

    const token = await buildProvider().getToken();

    expect(token.access_token).toBeTruthy();
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(readStorage().refresh_token).toBe('tcr1.bound-1');
  });

  it('keeps handing out a still-valid access token while the key store cannot be read', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0', 100);
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();
    const first = await provider.getToken();
    const stored = localStorage.getItem(AUTH_TOKEN_KEY);
    idb.abortTransactions = 2;

    const second = await provider.getToken();

    expect(second.access_token).toBe(first.access_token);
    await vi.waitFor(
      () =>
        expect(console.error).toHaveBeenCalledWith(
          expect.objectContaining({ name: 'TokenRefreshUnavailableError' })
        ),
      FLOW
    );
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(stored);
  });

  it('treats a proof that cannot be signed as unavailable, not as refused', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const sign = vi
      .spyOn(crypto.subtle, 'sign')
      .mockRejectedValue(new Error('signing failed'));
    const provider = buildProvider();

    const error = await provider.getToken().catch((e) => e);

    expect(error.name).toBe('TokenRefreshUnavailableError');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);

    sign.mockRestore();
    skipAhead(60_000);
    expect((await provider.getToken()).access_token).toBeTruthy();
  });

  it('keeps the sid of the stored sign-in through refreshes', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    vi.stubGlobal('fetch', boundIdentity('tcr1.bound-0', 60));
    const provider = buildProvider();

    await provider.getToken();
    await provider.getToken();

    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-2',
      dpop_nonce: 'tcn1.nonce-2',
      sid: 'sid-a',
      client_id: CLIENT_ID,
    });
  });

  it('gives a stored entry without a sid one when it next writes it', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const first = await provider.getToken();
    const again = await provider.getToken();

    expect(again.access_token).toBe(first.access_token);
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.nonce-1',
      sid: expect.stringMatching(SID_PATTERN),
      client_id: CLIENT_ID,
    });
  });

  it('drops its access token when another tab has stored a different sign-in', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const fetchMock = boundIdentity(['tcr1.bound-0', 'tcr1.user-2']);
    vi.stubGlobal('fetch', fetchMock);
    const tabB = buildProvider();
    const asUser1 = await tabB.getToken();

    // tab A logs out and signs in again as someone else
    storeBound('tcr1.user-2', 'tcn1.user-2', 'sid-b');
    const asUser2 = await tabB.getToken();

    expect(asUser2.access_token).toBeTruthy();
    expect(asUser2.access_token).not.toBe(asUser1.access_token);
    const calls = tokenCalls(fetchMock);
    expect(calls).toHaveLength(2);
    expect(sentParams(calls[1][1]).get('refresh_token')).toBe('tcr1.user-2');
    expect(proofNonce(calls[1][1])).toBe('tcn1.user-2');
    expect(readStorage()).toEqual({
      refresh_token: asUser2.refresh_token,
      dpop_nonce: 'tcn1.nonce-2',
      sid: 'sid-b',
      client_id: CLIENT_ID,
    });
  });

  it('discards a refresh result when a different sign-in was stored while it ran', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const identity = boundIdentity(['tcr1.bound-0', 'tcr1.user-2']);
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (sentParams(init).get('refresh_token') === 'tcr1.bound-0') {
        storeBound('tcr1.user-2', 'tcn1.user-2', 'sid-b');
      }
      return identity(url, init);
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    const calls = tokenCalls(fetchMock);
    expect(calls).toHaveLength(2);
    expect(sentParams(calls[1][1]).get('refresh_token')).toBe('tcr1.user-2');
    expect(token.refresh_token).toBe('tcr1.bound-2');
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-2',
      dpop_nonce: 'tcn1.nonce-2',
      sid: 'sid-b',
      client_id: CLIENT_ID,
    });
  });

  it('carries on with a sign-in another tab stored while this tab found no key', async () => {
    removeLocks();
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const fetchMock = boundIdentity('tcr1.user-2');
    vi.stubGlobal('fetch', fetchMock);
    idb.missGets = 1;

    const pending = buildProvider().getToken();
    storeBound('tcr1.user-2', 'tcn1.user-2', 'sid-b');
    const token = await pending;

    expect(token.access_token).toBeTruthy();
    const calls = tokenCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(sentParams(calls[0][1]).get('refresh_token')).toBe('tcr1.user-2');
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.nonce-1',
      sid: 'sid-b',
      client_id: CLIENT_ID,
    });
  });

  it('logs out when the stored sign-in disappears while a refresh runs', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const identity = boundIdentity('tcr1.bound-0');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        return identity(url, init);
      })
    );

    const token = await buildProvider().getToken();

    expect(token.access_token).toBeNull();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
  });

  it('gets an access token with one refresh after a reload and shows the editor', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.from-sign-in');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const href = window.location.href;

    renderEditor(buildProvider());

    expect(
      await screen.findByText('editor content', undefined, FLOW)
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(proofNonce(tokenCalls(fetchMock)[0][1])).toBe('tcn1.from-sign-in');
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.nonce-1',
      sid: expect.stringMatching(SID_PATTERN),
      client_id: CLIENT_ID,
    });
    expect(window.location.href).toBe(href);
    expect(
      fetchMock.mock.calls.some(([url]) => url.includes('/v2/auth/'))
    ).toBe(false);
  });

  it('sends one refresh for many concurrent callers', async () => {
    await storeNewKey();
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
    await storeNewKey();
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
      sid: expect.stringMatching(SID_PATTERN),
      client_id: CLIENT_ID,
    });
  });

  it('retries once on use_dpop_nonce without treating it as refused or unavailable', async () => {
    await storeNewKey();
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
      sid: expect.stringMatching(SID_PATTERN),
      client_id: CLIENT_ID,
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('treats use_dpop_nonce twice in a row as unavailable, not a sign-out', async () => {
    await storeNewKey();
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

  const unreadable400 = (error: Error) => ({
    status: 400,
    ok: false,
    headers: new Headers(),
    json: vi.fn().mockRejectedValue(error),
  });

  it('sends the token again when the body of a 400 cannot be read', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const identity = boundIdentity('tcr1.bound-0');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(unreadable400(new TypeError('network error')))
      .mockImplementation(identity);
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(tokenCalls(fetchMock)).toHaveLength(2);
    expect(token.access_token).toBeTruthy();
    expect(readStorage().refresh_token).toBe('tcr1.bound-1');
  });

  it('remembers no refusal when the body of a 400 cannot be read', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(unreadable400(new TypeError('network error')));
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const error = await provider.getToken().catch((e) => e);

    expect(error.name).toBe('TokenRefreshUnavailableError');
    expect(tokenCalls(fetchMock)).toHaveLength(2);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);

    fetchMock.mockImplementation(boundIdentity('tcr1.bound-0'));
    skipAhead(60_000);
    const token = await provider.getToken();

    expect(token.access_token).toBeTruthy();
    expect(tokenCalls(fetchMock)).toHaveLength(3);
  });

  it('treats a 400 whose body is not JSON as a refusal', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const fetchMock = vi
      .fn()
      .mockResolvedValue(unreadable400(new SyntaxError('Unexpected token <')));
    vi.stubGlobal('fetch', fetchMock);

    const error = await buildProvider()
      .getToken()
      .catch((e) => e);

    expect(error.name).not.toBe('TokenRefreshUnavailableError');
    expect(error.message).toBe('Unable to refresh auth tokens');
    expect(tokenCalls(fetchMock)).toHaveLength(1);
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
      sid: expect.stringMatching(SID_PATTERN),
      client_id: CLIENT_ID,
    });
  });

  it('keeps the session as it was when identity refuses the upgrade', async () => {
    const stillValid = jwtExpiringIn(3600);
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({ access_token: stillValid, refresh_token: 'raw-0' })
    );
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        answer({ status: 401, body: { message: 'failed to refresh token' } })
      );
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(true);
    expect(sentParams(fetchMock.mock.calls[1][1]).has('dpop')).toBe(false);
    expect(token.access_token).toBe(stillValid);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);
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

    const before = Date.now();
    await buildProvider().getToken();

    expect(sentParams(fetchMock.mock.calls[0][1]).get('dpop')).toBeTruthy();
    expect(readStorage()).toEqual({
      access_token: refreshed,
      refresh_token: 'raw-1',
      bind_checked_at: expect.any(Number),
    });
    expect(readStorage().bind_checked_at).toBeGreaterThanOrEqual(before);
  });

  it('does not force an upgrade within an hour of identity answering a proof with a plain token', async () => {
    const stillValid = jwtExpiringIn(3600);
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: stillValid,
        refresh_token: 'raw-0',
        bind_checked_at: Date.now() - 59 * 60 * 1000,
      })
    );
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(token.access_token).toBe(stillValid);
  });

  it('forces an upgrade again once that answer is an hour old', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(3600),
        refresh_token: 'raw-0',
        bind_checked_at: Date.now() - 61 * 60 * 1000,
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

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentParams(fetchMock.mock.calls[0][1]).get('dpop')).toBeTruthy();
    expect(token.refresh_token).toBe('tcr1.bound-1');
    expect(readStorage().bind_checked_at).toBeUndefined();
  });

  it('refreshes a plain session near expiry without a key, a proof or the lock within that hour', async () => {
    const checkedAt = Date.now() - 1000;
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(60),
        refresh_token: 'raw-0',
        bind_checked_at: checkedAt,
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
    const generateKey = vi.spyOn(crypto.subtle, 'generateKey');
    const lock = vi.spyOn(navigator.locks, 'request');

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(generateKey).not.toHaveBeenCalled();
    expect(lock).not.toHaveBeenCalled();
    expect(token.access_token).toBe(refreshed);
    expect(readStorage()).toEqual({
      access_token: refreshed,
      refresh_token: 'raw-1',
      bind_checked_at: checkedAt,
    });
  });

  it('refreshes a plain token again without a proof when identity cannot accept the proof', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(60),
        refresh_token: 'raw-0',
      })
    );
    const refreshed = jwtExpiringIn(3600);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        answer({ status: 400, body: { message: 'invalid proof' } })
      )
      .mockResolvedValueOnce(
        answer({
          status: 200,
          body: { access_token: refreshed, refresh_token: 'raw-1' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [first, second] = fetchMock.mock.calls.map(([, init]) =>
      sentParams(init)
    );
    expect(first.get('dpop')).toBeTruthy();
    expect(first.get('refresh_token')).toBe('raw-0');
    expect(second.has('dpop')).toBe(false);
    expect(second.get('refresh_token')).toBe('raw-0');
    expect(token.access_token).toBe(refreshed);
    expect(readStorage()).toEqual({
      access_token: refreshed,
      refresh_token: 'raw-1',
      bind_checked_at: expect.any(Number),
    });
    expect(console.error).not.toHaveBeenCalled();
  });

  it('treats a refusal of the plain retry as the refusal it is', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        // too close to expiry to be handed out while the refresh fails
        access_token: jwtExpiringIn(5),
        refresh_token: 'raw-0',
      })
    );
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        answer({ status: 400, body: { message: 'invalid proof' } })
      )
      .mockResolvedValueOnce(
        answer({ status: 401, body: { message: 'failed to refresh token' } })
      );
    vi.stubGlobal('fetch', fetchMock);

    const error = await buildProvider()
      .getToken()
      .catch((e) => e);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(error.name).not.toBe('TokenRefreshUnavailableError');
    expect(error.message).toBe('Unable to refresh auth tokens');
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
    expect(await storedKey()).toBeNull();
  });

  it('removes the stored token and the key on logout', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    vi.stubGlobal('fetch', boundIdentity('tcr1.bound-0'));
    const provider = buildProvider();
    await provider.getToken();

    await provider.logout();

    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(await storedKey()).toBeNull();
    expect((await provider.getToken()).access_token).toBeNull();
  });

  it('clears a bound token whose key is gone and shows the Log in modal', async () => {
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);

    renderEditor(buildProvider());

    expect(
      await screen.findByRole('button', { name: 'Log in' }, FLOW)
    ).toBeTruthy();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(tokenCalls(fetchMock)).toHaveLength(0);
    expect(screen.queryByText('editor content')).toBeNull();
  });

  it('keeps two tabs signed in while the stored bound token keeps changing', async () => {
    await storeNewKey();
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
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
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
    expect(readStorage().sid).toBe('sid-a');
  });

  it('gets both tabs a token when they load together and refresh the same bound token', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const identity = boundIdentity('tcr1.bound-0');
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const res = await identity(url, init);
      if (url === TOKEN_URL && res.status === 200) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return res;
    });
    vi.stubGlobal('fetch', fetchMock);
    const tabA = buildProvider();
    const tabB = buildProvider();

    const results = await settles(
      Promise.allSettled([tabA.getToken(), tabB.getToken()])
    );

    expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    for (const r of results) {
      expect(r.status === 'fulfilled' && r.value.access_token).toBeTruthy();
    }
    const sent = tokenCalls(fetchMock).map(([, init]) =>
      sentParams(init).get('refresh_token')
    );
    expect(new Set(sent).size).toBe(sent.length);
  });

  it('hands out a still-valid access token at once while the session lock is held elsewhere', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const fetchMock = boundIdentity('tcr1.bound-0', 60);
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();
    const first = await provider.getToken();
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    onTestFinished(() => release());
    void navigator.locks.request(
      `tinacms-auth-session:${CLIENT_ID}`,
      () => held
    );

    const second = await Promise.race([
      provider.getToken(),
      new Promise<'still waiting'>((resolve) =>
        setTimeout(() => resolve('still waiting'), 500)
      ),
    ]);

    expect(second).toMatchObject({ access_token: first.access_token });
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    release();
    await vi.waitFor(() => expect(tokenCalls(fetchMock)).toHaveLength(2), FLOW);
  });
});

// Puts a record straight into the key store, the way a script on the page could.
const plantKeyRecord = (record: unknown, id = CLIENT_ID) =>
  new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('tinacms-auth');
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('keys', 'readwrite');
      tx.oncomplete = () => {
        open.result.close();
        resolve();
      };
      tx.objectStore('keys').put(record, id);
    };
  });

// The record stored under `id`, read the way boundKey reads it.
const readKeyRecord = (id: string) =>
  new Promise<unknown>((resolve, reject) => {
    const open = indexedDB.open('tinacms-auth');
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const request = open.result
        .transaction('keys', 'readonly')
        .objectStore('keys')
        .get(id);
      request.onsuccess = () => {
        open.result.close();
        resolve(request.result);
      };
    };
  });

const STAGING_ID = `${CLIENT_ID}:pending`;

const publicX = async (keyPair: CryptoKeyPair) =>
  (await crypto.subtle.exportKey('jwk', keyPair.publicKey)).x;

const sentJwk = (init: RequestInit) =>
  proofParts(sentParams(init).get('dpop')).header.jwk;

// fails the test instead of hanging it when a promise never settles
const settles = <T,>(promise: Promise<T>, ms = FLOW.timeout) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      realSetTimeout(() => reject(new Error('did not settle')), ms)
    ),
  ]);

const rewriteStorage = (change: Record<string, unknown>) =>
  localStorage.setItem(
    AUTH_TOKEN_KEY,
    JSON.stringify({ ...readStorage(), ...change })
  );

const FOREIGN_ENTRY = JSON.stringify({
  refresh_token: 'tcr1.other-project',
  dpop_nonce: 'tcn1.other',
  sid: 'sid-other',
  client_id: 'other-project',
});

const prepareSignIn = (identityUrl = IDENTITY) => {
  vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
  vi.spyOn(window.location, 'reload').mockImplementation(() => {});
  localStorage.setItem(
    PKCE_STORAGE_KEY,
    JSON.stringify({
      code_verifier: 'verifier',
      state: 'state',
      client_id: CLIENT_ID,
      identity_api_url: identityUrl,
    })
  );
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  const signIn = (bindTokens = true) =>
    renderHook(() =>
      useTinaAuthRedirect(
        { code: 'code', state: 'state', error: null },
        true,
        bindTokens
      )
    );
  return { fetchMock, signIn };
};

const boundAnswer = (body: Record<string, unknown> = {}) =>
  answer({
    status: 200,
    body: {
      access_token: jwtExpiringIn(3600),
      refresh_token: 'tcr1.signed-in',
      dpop_nonce: 'tcn1.signed-in',
      ...body,
    },
  });

describe('signing key that someone else put in the store', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
  });

  it('replaces a key already in the store at sign-in and signs with the new one', async () => {
    const planted = await p256(false);
    await plantKeyRecord(planted);
    const sign = vi.spyOn(crypto.subtle, 'sign');
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    const jwk = sentJwk(fetchMock.mock.calls[0][1]);
    expect(jwk.x).not.toBe(await publicX(planted));
    expect(sign.mock.calls.some(([, key]) => key === planted.privateKey)).toBe(
      false
    );
    const stored = await storedKey();
    expect(stored).not.toBe(planted);
    expect(jwk.x).toBe(await publicX(stored));
  });

  it('binds an upgraded session to a key made for it', async () => {
    const existing = await storeNewKey();
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(3600),
        refresh_token: 'raw-0',
      })
    );
    const fetchMock = vi.fn().mockResolvedValue(boundAnswer());
    vi.stubGlobal('fetch', fetchMock);

    await buildProvider().getToken();

    const jwk = sentJwk(fetchMock.mock.calls[0][1]);
    expect(jwk.x).not.toBe(await publicX(existing));
    expect(await publicX(await storedKey())).toBe(jwk.x);
    expect(readStorage().refresh_token).toBe('tcr1.signed-in');
    expect(await readKeyRecord(STAGING_ID)).toBeUndefined();
  });

  it('treats a record that is not a key pair as no key', async () => {
    await plantKeyRecord({ privateKey: 1, publicKey: 1 });

    expect(await storedKey()).toBeNull();
    expect(await findKeyPair(CLIENT_ID)).toBe('missing');
    const created = await storeNewKey();
    expect(created.privateKey).toBeInstanceOf(CryptoKey);
    expect(await findKeyPair(CLIENT_ID)).toBe(created);
  });

  it('treats an extractable key as no key', async () => {
    await plantKeyRecord(await p256(true));

    expect(await storedKey()).toBeNull();
    expect(await findKeyPair(CLIENT_ID)).toBe('missing');
  });

  it('signs out a bound token whose stored key is junk instead of retrying it', async () => {
    await plantKeyRecord({ privateKey: 1, publicKey: 1 });
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(token.access_token).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
  });
});

describe('stored entry that was changed or damaged', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    await storeNewKey();
  });

  it('settles when the stored sid is rewritten while a refresh for the same token runs', async () => {
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const identity = boundIdentity('tcr1.bound-0');
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url === TOKEN_URL) {
        rewriteStorage({ sid: 'sid-z' });
      }
      return identity(url, init);
    });
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const token = await settles(provider.getToken());
    const again = await settles(provider.getToken());

    expect(token.access_token).toBeTruthy();
    expect(again.access_token).toBe(token.access_token);
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.nonce-1',
      sid: 'sid-z',
      client_id: CLIENT_ID,
    });
  });

  it('settles and keeps its access token with a sid that is not a string', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        refresh_token: 'tcr1.bound-0',
        dpop_nonce: 'tcn1.stored',
        sid: 42,
        client_id: CLIENT_ID,
      })
    );
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const token = await settles(provider.getToken());
    const again = await settles(provider.getToken());

    expect(token.access_token).toBeTruthy();
    expect(again.access_token).toBe(token.access_token);
    expect(tokenCalls(fetchMock)).toHaveLength(1);
  });

  it('settles when a sid is written into a plain session while it refreshes', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(60),
        refresh_token: 'raw-0',
      })
    );
    const refreshed = jwtExpiringIn(3600, { gen: 'plain' });
    const fetchMock = vi.fn(async () => {
      rewriteStorage({ sid: 'sid-z' });
      return answer({
        status: 200,
        body: { access_token: refreshed, refresh_token: 'raw-1' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = await settles(buildProvider().getToken());

    expect(token.access_token).toBe(refreshed);
    expect(readStorage().refresh_token).toBe('raw-1');
  });

  it('ignores a stored nonce that is not a string and keeps the session', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        refresh_token: 'tcr1.bound-0',
        dpop_nonce: { n: 1 },
        client_id: CLIENT_ID,
      })
    );
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(token.access_token).toBeTruthy();
    const proof = proofParts(
      sentParams(tokenCalls(fetchMock)[0][1]).get('dpop')
    );
    expect('nonce' in proof.payload).toBe(false);
    expect(readStorage().dpop_nonce).toBe('tcn1.nonce-1');
  });

  it('treats an entry that is not a JSON object as logged out without throwing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    for (const raw of ['{not json', '"text"', '[1]', '42']) {
      localStorage.setItem(AUTH_TOKEN_KEY, raw);
      const token = await buildProvider().getToken();
      expect(token.access_token).toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not store a nonce from sign-in that is not a string', async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer({ dpop_nonce: { n: 1 } }));

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(readStorage().refresh_token).toBe('tcr1.signed-in');
    expect('dpop_nonce' in readStorage()).toBe(false);
  });
});

describe('two projects on one origin', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    await storeNewKey();
  });

  it("leaves another project's bound entry alone, even on logout", async () => {
    localStorage.setItem(AUTH_TOKEN_KEY, FOREIGN_ENTRY);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const token = await provider.getToken();
    await provider.logout();

    expect(token).toEqual({
      access_token: null,
      id_token: null,
      refresh_token: null,
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(FOREIGN_ENTRY);
    expect(await storedKey()).toBeNull();
  });

  it("shows the Log in modal for another project's entry", async () => {
    localStorage.setItem(AUTH_TOKEN_KEY, FOREIGN_ENTRY);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    renderEditor(buildProvider());

    expect(
      await screen.findByRole('button', { name: 'Log in' }, FLOW)
    ).toBeTruthy();
    expect(tokenCalls(fetchMock)).toHaveLength(0);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(FOREIGN_ENTRY);
  });

  it("replaces another project's entry when this project signs in", async () => {
    localStorage.setItem(AUTH_TOKEN_KEY, FOREIGN_ENTRY);
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(readStorage()).toMatchObject({
      refresh_token: 'tcr1.signed-in',
      client_id: CLIENT_ID,
    });
  });

  it('uses an entry that names this project', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        refresh_token: 'tcr1.bound-0',
        dpop_nonce: 'tcn1.stored',
        sid: 'sid-a',
        client_id: CLIENT_ID,
      })
    );
    vi.stubGlobal('fetch', boundIdentity('tcr1.bound-0'));

    const token = await buildProvider().getToken();

    expect(token.access_token).toBeTruthy();
    expect(readStorage()).toEqual({
      refresh_token: 'tcr1.bound-1',
      dpop_nonce: 'tcn1.nonce-1',
      sid: 'sid-a',
      client_id: CLIENT_ID,
    });
  });
});

describe('end of a bound refresh after another tab changed storage', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    await storeNewKey();
  });

  it('returns the plain tokens another tab stored during a bound refresh', async () => {
    storeBound('tcr1.bound-0');
    const identity = boundIdentity('tcr1.bound-0');
    const plain = {
      access_token: jwtExpiringIn(3600, { gen: 'plain' }),
      refresh_token: 'raw-other',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        localStorage.setItem(AUTH_TOKEN_KEY, JSON.stringify(plain));
        return identity(url, init);
      })
    );

    const token = await buildProvider().getToken();

    expect(token.access_token).toBe(plain.access_token);
    expect(readStorage()).toEqual(plain);
  });

  it('reuses the access token it already holds for the sign-in stored meanwhile', async () => {
    removeLocks();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    const identity = boundIdentity(['tcr1.bound-0', 'tcr1.user-2']);
    const provider = buildProvider();
    let asUser2: ReturnType<TinaCloudAuthProvider['getToken']> | undefined;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (sentParams(init).get('refresh_token') === 'tcr1.bound-0') {
        // tab A signs in as someone else and this tab refreshes for them
        storeBound('tcr1.user-2', 'tcn1.user-2', 'sid-b');
        asUser2 = provider.getToken();
        await asUser2;
      }
      return identity(url, init);
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = await provider.getToken();

    expect(tokenCalls(fetchMock)).toHaveLength(2);
    expect(token.access_token).toBe((await asUser2).access_token);
  });
});

describe('providers that do not keep tokens in localStorage', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
  });

  it('signs in exactly as before: no proof, no key, both tokens stored', async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(
      answer({
        status: 200,
        body: { access_token: 'access', refresh_token: 'raw-refresh' },
      })
    );

    signIn(false);

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(await storedKey()).toBeNull();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(
      JSON.stringify({ access_token: 'access', refresh_token: 'raw-refresh' })
    );
  });

  it('binds only in LOCAL_STORAGE mode', () => {
    const options = {
      clientId: CLIENT_ID,
      identityApiUrl: IDENTITY,
      frontendUrl: 'https://app.example.com',
    };
    expect(buildProvider().bindsTokens).toBe(true);
    expect(
      new TinaCloudAuthProvider({ ...options, tokenStorage: 'MEMORY' })
        .bindsTokens
    ).toBe(false);
    expect(
      new TinaCloudAuthProvider({
        ...options,
        tokenStorage: 'CUSTOM',
        getTokenFn: async () => null,
      }).bindsTokens
    ).toBe(false);
  });
});

describe('identity URL with a trailing slash', () => {
  beforeEach(async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
  });

  it('refreshes at /oauth/token and signs the proof for that URL', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0');
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);

    await new TinaCloudAuthProvider({
      clientId: CLIENT_ID,
      identityApiUrl: `${IDENTITY}/`,
      frontendUrl: 'https://app.example.com',
      tokenStorage: 'LOCAL_STORAGE',
    }).getToken();

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TOKEN_URL]);
    const proof = proofParts(
      sentParams(fetchMock.mock.calls[0][1]).get('dpop')
    );
    expect(proof.payload.htu).toBe(TOKEN_URL);
  });

  it('exchanges the sign-in code at /oauth/token and signs the proof for that URL', async () => {
    const { fetchMock, signIn } = prepareSignIn(`${IDENTITY}//`);
    fetchMock.mockResolvedValueOnce(boundAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(fetchMock.mock.calls[0][0]).toBe(TOKEN_URL);
    const proof = proofParts(
      sentParams(fetchMock.mock.calls[0][1]).get('dpop')
    );
    expect(proof.payload.htu).toBe(TOKEN_URL);
  });
});

// A CryptoKey stand-in that reports the given properties, for keys WebCrypto
// itself refuses to make (a private ECDSA key that may not sign).
const lookalike = (key: CryptoKey, overrides: Record<string, unknown>) => {
  const fake = Object.create(key);
  for (const [name, value] of Object.entries({
    type: key.type,
    extractable: key.extractable,
    algorithm: key.algorithm,
    usages: key.usages,
    ...overrides,
  })) {
    Object.defineProperty(fake, name, { value });
  }
  return fake as CryptoKey;
};

describe('sign-in keeps the key only once a token is bound to it', () => {
  let idb: ReturnType<typeof fakeIndexedDB>;

  beforeEach(() => {
    idb = fakeIndexedDB();
    vi.stubGlobal('indexedDB', idb);
  });

  it('exchanges the code once under StrictMode and keeps the key that redeemed it', async () => {
    const { fetchMock } = prepareSignIn();
    let redeemed = 0;
    let redeemingJwk: { x: string; y: string } | undefined;
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const dpop = sentParams(init).get('dpop');
      if (redeemed > 0) {
        return answer({ status: 400, body: { error: 'invalid_grant' } });
      }
      if (!dpop || proofParts(dpop).payload.nonce !== 'tcn1.first') {
        return answer({
          status: 400,
          body: { error: 'use_dpop_nonce', dpop_nonce: 'tcn1.first' },
        });
      }
      redeemed += 1;
      redeemingJwk = proofParts(dpop).header.jwk;
      return boundAnswer();
    });

    const { result } = renderHook(
      () =>
        useTinaAuthRedirect(
          { code: 'code', state: 'state', error: null },
          true,
          true
        ),
      { wrapper: React.StrictMode }
    );

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(redeemed).toBe(1);
    // one flow: the nonce answer, then the redeeming request
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.status).not.toBe('failed');
    const stored = await storedKey();
    const storedJwk = await crypto.subtle.exportKey('jwk', stored.publicKey);
    expect(thumbprint(storedJwk as { x: string; y: string })).toBe(
      thumbprint(redeemingJwk)
    );
  });

  it('leaves the stored key and session alone when the exchange fails', async () => {
    const existing = await storeNewKey();
    storeBound('tcr1.existing', 'tcn1.existing', 'sid-a');
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(
      answer({ status: 403, body: { message: 'no access' } })
    );
    sessionStorage.setItem(ACCOUNT_SELECTION_KEY, String(Date.now()));

    const { result } = signIn();

    await vi.waitFor(() => expect(result.current.status).toBe('failed'), FLOW);
    expect(sentParams(fetchMock.mock.calls[0][1]).get('dpop')).toBeTruthy();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);
    expect(await storedKey()).toBe(existing);
  });

  it('fails the sign-in and stores nothing when the key cannot be stored', async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockImplementation(async () => {
      idb.failOpens = 1; // the store breaks after the key was made
      return boundAnswer();
    });

    const { result } = signIn();

    await vi.waitFor(
      () =>
        expect(result.current).toEqual({
          status: 'failed',
          message: LOGIN_FAILED_MESSAGE,
        }),
      FLOW
    );
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(window.location.reload).not.toHaveBeenCalled();
    expect(await storedKey()).toBeNull();
  });

  it('signs in without a proof when the key store cannot be opened', async () => {
    idb.failOpens = 1;
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(
      answer({
        status: 200,
        body: { access_token: 'access', refresh_token: 'raw-refresh' },
      })
    );

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(readStorage()).toEqual({
      access_token: 'access',
      refresh_token: 'raw-refresh',
    });
  });

  it('treats a stored private key that may not sign as no key', async () => {
    const real = await p256(false);
    await plantKeyRecord({
      privateKey: lookalike(real.privateKey, { usages: ['verify'] }),
      publicKey: real.publicKey,
    });
    expect(await storedKey()).toBeNull();
    expect(await findKeyPair(CLIENT_ID)).toBe('missing');

    // the same stand-in that may sign is accepted: the usage is what counts
    await plantKeyRecord({
      privateKey: lookalike(real.privateKey, { usages: ['sign'] }),
      publicKey: real.publicKey,
    });
    expect(await findKeyPair(CLIENT_ID)).not.toBe('missing');
  });
});

describe('TinaCloudProvider tells the sign-in whether to bind', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    window.history.pushState({}, '', '/?code=code&state=state');
  });

  afterEach(() => {
    window.history.pushState({}, '', '/');
  });

  const signInThrough = async (
    tokenStorage: 'MEMORY' | 'LOCAL_STORAGE',
    tokenAnswer: ReturnType<typeof answer>
  ) => {
    const { fetchMock } = prepareSignIn();
    fetchMock.mockImplementation(async (url: string) =>
      url === TOKEN_URL ? tokenAnswer : answer({ status: 200, body: {} })
    );
    renderEditor(
      new TinaCloudAuthProvider({
        clientId: CLIENT_ID,
        identityApiUrl: IDENTITY,
        frontendUrl: 'https://app.example.com',
        tokenStorage,
      })
    );
    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    return sentParams(tokenCalls(fetchMock)[0][1]);
  };

  it('sends no proof for a provider that keeps tokens in memory', async () => {
    const sent = await signInThrough(
      'MEMORY',
      answer({
        status: 200,
        body: { access_token: 'access', refresh_token: 'raw-refresh' },
      })
    );

    expect(sent.get('code')).toBe('code');
    expect(sent.has('dpop')).toBe(false);
    expect(await storedKey()).toBeNull();
  });

  it('sends a proof for a provider that keeps tokens in localStorage', async () => {
    const sent = await signInThrough('LOCAL_STORAGE', boundAnswer());

    expect(sent.get('code')).toBe('code');
    expect(sent.get('dpop')).toBeTruthy();
    expect(readStorage().client_id).toBe(CLIENT_ID);
  });
});

describe('stored entries the provider cannot use', () => {
  it('refreshes an access token that is not a JWT instead of failing', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({ access_token: 'abc', refresh_token: 'raw-0' })
    );
    const refreshed = jwtExpiringIn(3600, { gen: 'plain' });
    const fetchMock = vi.fn(async (url: string) =>
      url === TOKEN_URL
        ? answer({
            status: 200,
            body: { access_token: refreshed, refresh_token: 'raw-1' },
          })
        : answer({ status: 200, body: { id: 'user-1' } })
    );
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    expect((await provider.getToken()).access_token).toBe(refreshed);
    expect(await provider.getUser()).toEqual({ id: 'user-1' });
    expect(readStorage().refresh_token).toBe('raw-1');
  });

  it('leaves a bound entry that names no project alone', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    await storeNewKey();
    const entry = JSON.stringify({
      refresh_token: 'tcr1.bound-0',
      dpop_nonce: 'tcn1.stored',
      sid: 'sid-a',
    });
    localStorage.setItem(AUTH_TOKEN_KEY, entry);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(token.access_token).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(entry);
  });

  it('lets this project sign in over a bound entry that names no project', async () => {
    vi.stubGlobal('indexedDB', fakeIndexedDB());
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({ refresh_token: 'tcr1.bound-0', sid: 'sid-a' })
    );
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(readStorage()).toMatchObject({
      refresh_token: 'tcr1.signed-in',
      client_id: CLIENT_ID,
    });
  });
});

describe('key store database in a shape it does not expect', () => {
  let idb: ReturnType<typeof fakeIndexedDB>;

  beforeEach(() => {
    idb = fakeIndexedDB();
    vi.stubGlobal('indexedDB', idb);
  });

  const signInBound = async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    const jwk = sentJwk(fetchMock.mock.calls[0][1]);
    expect(readStorage().refresh_token).toBe('tcr1.signed-in');
    const stored = await findKeyPair(CLIENT_ID);
    expect(stored).not.toBe('missing');
    expect(stored).not.toBe('failed');
    expect(jwk.x).toBe(await publicX(stored as CryptoKeyPair));
  };

  it('binds a sign-in when the database is at a higher version without the key store', async () => {
    idb.replaceDatabase(3);
    await signInBound();
  });

  it('binds a sign-in when the database is at version 1 without the key store', async () => {
    idb.replaceDatabase(1);
    await signInBound();
  });

  it('lets another tab upgrade the database while this tab has it open', async () => {
    const keyPair = await storeNewKey();
    idb.holdRequests = true;
    const finding = findKeyPair(CLIENT_ID);
    await vi.waitFor(() => expect(idb.heldRequests()).toBe(1), FLOW);

    let blocked = false;
    const upgraded = new Promise<string>((resolve, reject) => {
      const open = indexedDB.open('tinacms-auth', 2);
      open.onblocked = () => {
        blocked = true;
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        open.result.close();
        resolve('opened');
      };
    });

    let opened = false;
    upgraded.then(() => {
      opened = true;
    });
    await vi.waitFor(() => expect(blocked).toBe(true), FLOW);
    expect(opened).toBe(false);

    idb.releaseRequests();

    expect(await settles(upgraded, 1000)).toBe('opened');
    expect(await publicX((await finding) as CryptoKeyPair)).toBe(
      await publicX(keyPair)
    );
  });

  it('clears a bound token and shows the Log in modal when the database was replaced by an empty one', async () => {
    await storeNewKey();
    storeBound('tcr1.bound-0', 'tcn1.stored', 'sid-a');
    idb.replaceDatabase(1);
    const fetchMock = boundIdentity('tcr1.bound-0');
    vi.stubGlobal('fetch', fetchMock);

    renderEditor(buildProvider());

    expect(
      await screen.findByRole('button', { name: 'Log in' }, FLOW)
    ).toBeTruthy();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
    expect(tokenCalls(fetchMock)).toHaveLength(0);
  });
});

describe('key store that does not answer', () => {
  let idb: ReturnType<typeof fakeIndexedDB>;

  beforeEach(() => {
    idb = fakeIndexedDB();
    vi.stubGlobal('indexedDB', idb);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const fakeTimers = () =>
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

  it('treats an open that does not answer within 3 seconds as a failed read', async () => {
    fakeTimers();
    idb.hangOpens = 1;
    let settled = false;
    const found = findKeyPair(CLIENT_ID).finally(() => {
      settled = true;
    });

    await vi.advanceTimersByTimeAsync(2900);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(100);

    expect(await settles(found, 1000)).toBe('failed');
  });

  it('treats a transaction that does not answer within 3 seconds as a failed write and leaves the record as it was', async () => {
    const existing = await storeNewKey();
    const fresh = await p256(false);
    fakeTimers();
    idb.holdRequests = true;

    const storing = storeKeyPair(CLIENT_ID, fresh);
    await vi.waitFor(() => expect(idb.heldRequests()).toBe(1), FLOW);
    await vi.advanceTimersByTimeAsync(3000);

    expect(await settles(storing, 1000)).toBeNull();
    vi.useRealTimers();
    idb.releaseRequests();
    expect(await publicX(await storedKey())).toBe(await publicX(existing));
  });

  it('counts a write as stored when its commit lands after the 3 seconds', async () => {
    const fresh = await p256(false);
    fakeTimers();
    idb.holdCommits = true;

    const storing = storeKeyPair(CLIENT_ID, fresh);
    await vi.waitFor(() => expect(idb.heldCommits()).toBe(1), FLOW);
    await vi.advanceTimersByTimeAsync(3000);
    idb.releaseCommits();

    expect(await settles(storing, 1000)).toEqual({ previous: undefined });
    vi.useRealTimers();
    expect(await publicX(await storedKey())).toBe(await publicX(fresh));
  });

  it('treats a write whose commit never lands as failed after a second 3 seconds', async () => {
    const fresh = await p256(false);
    fakeTimers();
    idb.holdCommits = true;

    const storing = storeKeyPair(CLIENT_ID, fresh);
    await vi.waitFor(() => expect(idb.heldCommits()).toBe(1), FLOW);
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(3000);

    expect(await settles(storing, 1000)).toBeNull();
  });

  it('releases the session lock and refreshes without a proof when the key store does not answer', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(60),
        refresh_token: 'raw-0',
      })
    );
    const fetchMock = vi.fn().mockResolvedValue(
      answer({
        status: 200,
        body: { access_token: jwtExpiringIn(3600), refresh_token: 'raw-1' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    fakeTimers();
    idb.hangOpens = 1;

    const pending = buildProvider().getToken();
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(1000);
      expect(fetchMock).toHaveBeenCalled();
    }, FLOW);
    const token = await settles(pending, 1000);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(token.refresh_token).toBe('raw-1');
    expect(
      await navigator.locks.request(
        `tinacms-auth-session:${CLIENT_ID}`,
        { ifAvailable: true },
        (lock) => !!lock
      )
    ).toBe(true);
  });
});

describe('binding a plain session', () => {
  let idb: ReturnType<typeof fakeIndexedDB>;

  beforeEach(() => {
    idb = fakeIndexedDB();
    vi.stubGlobal('indexedDB', idb);
  });

  const storePlain = (accessLifetime: number, change = {}) =>
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(accessLifetime),
        refresh_token: 'raw-0',
        ...change,
      })
    );

  const plainAnswer = () =>
    answer({
      status: 200,
      body: { access_token: jwtExpiringIn(3600), refresh_token: 'raw-1' },
    });

  const proofsSignedBy = async (
    fetchMock: ReturnType<typeof vi.fn>,
    keyPair: CryptoKeyPair
  ) => {
    const x = await publicX(keyPair);
    return tokenCalls(fetchMock).filter(([, init]) => {
      const dpop = sentParams(init).get('dpop');
      return dpop && proofParts(dpop).header.jwk.x === x;
    });
  };

  it('keeps a session plain on the next load when the store takes no writes', async () => {
    const existing = await storeNewKey();
    idb.failPuts = true;
    const { fetchMock, signIn } = prepareSignIn();
    const accessToken = jwtExpiringIn(3600);
    fetchMock.mockResolvedValue(
      answer({
        status: 200,
        body: { access_token: accessToken, refresh_token: 'raw-refresh' },
      })
    );
    const { unmount } = signIn();
    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    unmount();
    expect(readStorage()).toEqual({
      access_token: accessToken,
      refresh_token: 'raw-refresh',
    });

    const token = await buildProvider().getToken();

    expect(await proofsSignedBy(fetchMock, existing)).toHaveLength(0);
    expect(tokenCalls(fetchMock)).toHaveLength(1);
    expect(token).toMatchObject({
      access_token: accessToken,
      refresh_token: 'raw-refresh',
    });
    expect(readStorage().refresh_token).toBe('raw-refresh');
  });

  it('binds a plain session refreshed near expiry to a key made for it', async () => {
    const existing = await storeNewKey();
    storePlain(60);
    const fetchMock = vi.fn().mockResolvedValue(boundAnswer());
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    const jwk = sentJwk(fetchMock.mock.calls[0][1]);
    expect(jwk.x).not.toBe(await publicX(existing));
    expect(await publicX(await storedKey())).toBe(jwk.x);
    expect(token.refresh_token).toBe('tcr1.signed-in');
    expect(readStorage().refresh_token).toBe('tcr1.signed-in');
    expect(await readKeyRecord(STAGING_ID)).toBeUndefined();
  });

  it('refreshes a plain session near expiry without a proof when the store takes no writes', async () => {
    const existing = await storeNewKey();
    storePlain(60);
    idb.failPuts = true;
    const fetchMock = vi.fn().mockResolvedValue(plainAnswer());
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(await proofsSignedBy(fetchMock, existing)).toHaveLength(0);
    expect(token.refresh_token).toBe('raw-1');
    expect(readStorage().refresh_token).toBe('raw-1');
  });

  it('refreshes the plain token again without a proof when identity refuses it with one', async () => {
    storePlain(60);
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) =>
      sentParams(init).has('dpop')
        ? answer({ status: 401, body: { message: 'refused' } })
        : plainAnswer()
    );
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    const sent = tokenCalls(fetchMock).map(([, init]) => sentParams(init));
    expect(sent).toHaveLength(2);
    expect(sent[0].has('dpop')).toBe(true);
    expect(sent[1].has('dpop')).toBe(false);
    expect(sent[1].get('refresh_token')).toBe('raw-0');
    expect(token.refresh_token).toBe('raw-1');
    expect(readStorage()).toEqual({
      access_token: expect.any(String),
      refresh_token: 'raw-1',
      bind_checked_at: expect.any(Number),
    });
  });

  it('refuses a plain token that identity refuses both with and without a proof', async () => {
    // too close to expiry to be handed out while the refresh fails
    storePlain(5);
    const fetchMock = vi
      .fn()
      .mockResolvedValue(answer({ status: 401, body: { message: 'refused' } }));
    vi.stubGlobal('fetch', fetchMock);
    const provider = buildProvider();

    const error = await provider.getToken().catch((e) => e);
    await expect(provider.getToken()).rejects.toThrow(
      'Unable to refresh auth tokens'
    );

    expect(error.name).not.toBe('TokenRefreshUnavailableError');
    expect(error.message).toBe('Unable to refresh auth tokens');
    const sent = tokenCalls(fetchMock).map(([, init]) => sentParams(init));
    expect(sent).toHaveLength(2);
    expect(sent[0].has('dpop')).toBe(true);
    expect(sent[1].has('dpop')).toBe(false);
  });

  it('releases a caller with a still-valid token by the first attempt timeout when a nonce challenge comes first', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    onTestFinished(() => vi.useRealTimers());
    storePlain(60);
    const stored = readStorage();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve(
                  answer({
                    status: 400,
                    body: { error: 'use_dpop_nonce', dpop_nonce: 'tcn1.fresh' },
                  })
                ),
              8000
            )
          )
      )
      .mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            );
          })
      );
    vi.stubGlobal('fetch', fetchMock);
    const untilCalled = async (times: number) => {
      while (fetchMock.mock.calls.length < times) {
        await new Promise((resolve) => realSetTimeout(resolve, 5));
      }
    };
    let released = false;
    const result = buildProvider()
      .getToken()
      .finally(() => {
        released = true;
      });

    await settles(untilCalled(1));
    await vi.advanceTimersByTimeAsync(8000);
    await settles(untilCalled(2));
    await vi.advanceTimersByTimeAsync(2900);
    expect(released).toBe(false);
    await vi.advanceTimersByTimeAsync(100);

    expect(await settles(result, 1000)).toMatchObject({
      access_token: stored.access_token,
      refresh_token: 'raw-0',
    });
  });

  it('ends the first attempt when a nonce challenge leaves no time for another request', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    onTestFinished(() => vi.useRealTimers());
    storePlain(60);
    const stored = readStorage();
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(
              () =>
                resolve(
                  answer({
                    status: 400,
                    body: { error: 'use_dpop_nonce', dpop_nonce: 'tcn1.fresh' },
                  })
                ),
              10_900
            )
          )
      )
      .mockImplementation(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            );
          })
      );
    vi.stubGlobal('fetch', fetchMock);
    const result = buildProvider().getToken();

    while (fetchMock.mock.calls.length < 1) {
      await new Promise((resolve) => realSetTimeout(resolve, 5));
    }
    await vi.advanceTimersByTimeAsync(10_900);

    expect(await settles(result, 1000)).toMatchObject({
      access_token: stored.access_token,
      refresh_token: 'raw-0',
    });
  });

  it('does not open the key store again in this tab once it could not make a key', async () => {
    storePlain(60);
    idb.failPuts = true;
    let generation = 0;
    const fetchMock = vi.fn(async () => {
      generation += 1;
      return answer({
        status: 200,
        body: {
          access_token: jwtExpiringIn(60),
          refresh_token: `raw-${generation}`,
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const opens = vi.spyOn(idb, 'open');
    const provider = buildProvider();

    await provider.getToken();
    const opensAfterFirst = opens.mock.calls.length;
    const second = await provider.getToken();

    expect(opensAfterFirst).toBeGreaterThan(0);
    expect(opens).toHaveBeenCalledTimes(opensAfterFirst);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchMock.mock.calls) {
      expect(sentParams(init).has('dpop')).toBe(false);
    }
    expect(second.refresh_token).toBe('raw-2');
  });

  it('binds a plain session once when two tabs ask for a token at the same time', async () => {
    storePlain(3600);
    const stored = readStorage();
    const live = new Set(['raw-0']);
    let boundTo: string | undefined;
    let generation = 0;
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      const params = sentParams(init);
      const dpop = params.get('dpop');
      const x = dpop && proofParts(dpop).header.jwk.x;
      const refreshToken = params.get('refresh_token');
      const plain = refreshToken === 'raw-0';
      if (!x || (!plain && x !== boundTo) || !live.delete(refreshToken ?? '')) {
        return answer({ status: 401, body: { message: 'refused' } });
      }
      boundTo ??= x;
      generation += 1;
      const next = `tcr1.bound-${generation}`;
      live.add(next);
      return answer({
        status: 200,
        body: {
          access_token: jwtExpiringIn(3600, { gen: generation }),
          refresh_token: next,
          dpop_nonce: `tcn1.nonce-${generation}`,
        },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const tabA = buildProvider();
    const tabB = buildProvider();

    const [fromA, fromB] = await Promise.all([
      tabA.getToken(),
      tabB.getToken(),
    ]);

    const plainCalls = tokenCalls(fetchMock).filter(
      ([, init]) => sentParams(init).get('refresh_token') === 'raw-0'
    );
    expect(plainCalls).toHaveLength(1);
    expect(sentParams(plainCalls[0][1]).get('dpop')).toBeTruthy();
    expect(fromA.refresh_token).toMatch(/^tcr1\./);
    expect(fromB).toMatchObject({
      access_token: stored.access_token,
      refresh_token: 'raw-0',
    });
    await vi.waitFor(
      async () =>
        expect((await tabB.getToken()).refresh_token).toMatch(/^tcr1\./),
      FLOW
    );
    expect(live.has(readStorage().refresh_token)).toBe(true);
    expect(await publicX(await storedKey())).toBe(boundTo);
  });

  const heldBinding = () => {
    let sent = false;
    let release: () => void = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (sentParams(init).get('refresh_token') !== 'raw-0') {
        return boundAnswer({ refresh_token: 'tcr1.refreshed' });
      }
      sent = true;
      await released;
      return boundAnswer({ refresh_token: 'tcr1.upgraded' });
    });
    vi.stubGlobal('fetch', fetchMock);
    onTestFinished(() => release());
    return { fetchMock, release, wasSent: () => sent };
  };

  const withinHalfASecond = <T,>(result: Promise<T>) =>
    Promise.race([
      result,
      new Promise<'still waiting'>((resolve) =>
        setTimeout(() => resolve('still waiting'), 500)
      ),
    ]);

  it.each([
    ['on load', 3600],
    ['near expiry', 60],
  ])(
    'hands a tab its still-valid session at once while another tab is binding it %s',
    async (_when, accessLifetime) => {
      storePlain(accessLifetime);
      const stored = readStorage();
      const { fetchMock, release, wasSent } = heldBinding();
      const tabA = buildProvider();
      const tabB = buildProvider();
      const binding = tabA.getToken();
      await vi.waitFor(() => expect(wasSent()).toBe(true), FLOW);

      const fromB = await withinHalfASecond(tabB.getToken());

      expect(fromB).toMatchObject({
        access_token: stored.access_token,
        refresh_token: 'raw-0',
      });
      expect(tokenCalls(fetchMock)).toHaveLength(1);

      release();
      await binding;
      await vi.waitFor(
        async () =>
          expect((await tabB.getToken()).refresh_token).toMatch(/^tcr1\./),
        FLOW
      );
      expect(
        tokenCalls(fetchMock).filter(
          ([, init]) => sentParams(init).get('refresh_token') === 'raw-0'
        )
      ).toHaveLength(1);
    }
  );

  it('keeps the key and entry of a sign-in that completes while a plain session is being bound', async () => {
    storePlain(3600);
    const { fetchMock, signIn } = prepareSignIn();
    let upgradeSent = false;
    let answerUpgrade: () => void = () => {};
    const upgradeAnswered = new Promise<void>((resolve) => {
      answerUpgrade = resolve;
    });
    let signInJwk: { x: string } | undefined;
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const params = sentParams(init);
      if (params.get('refresh_token') === 'raw-0') {
        upgradeSent = true;
        await upgradeAnswered;
        return boundAnswer({ refresh_token: 'tcr1.upgraded' });
      }
      signInJwk = sentJwk(init);
      return boundAnswer();
    });

    const upgrade = buildProvider().getToken();
    await vi.waitFor(() => expect(upgradeSent).toBe(true), FLOW);
    signIn();
    await vi.waitFor(() => expect(signInJwk).toBeDefined(), FLOW);
    await new Promise((resolve) => setTimeout(resolve, 50));
    // the sign-in waits its turn while the upgrade is under way
    expect(readStorage().refresh_token).toBe('raw-0');

    answerUpgrade();
    await upgrade;
    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );

    expect(readStorage()).toMatchObject({
      refresh_token: 'tcr1.signed-in',
      client_id: CLIENT_ID,
    });
    expect(await publicX(await storedKey())).toBe(signInJwk?.x);
  });

  it('carries on as a plain session when the key for its upgrade cannot be stored', async () => {
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({
        access_token: jwtExpiringIn(3600),
        refresh_token: 'raw-0',
      })
    );
    const refreshed = jwtExpiringIn(3600);
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (!sentParams(init).has('dpop')) {
        return answer({
          status: 200,
          body: { access_token: refreshed, refresh_token: 'raw-1' },
        });
      }
      idb.failOpens = 1; // the store breaks after the key was made
      return boundAnswer();
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentParams(fetchMock.mock.calls[1][1]).has('dpop')).toBe(false);
    expect(token.access_token).toBe(refreshed);
    expect(readStorage()).toEqual({
      access_token: refreshed,
      refresh_token: 'raw-1',
    });
    expect(await storedKey()).toBeNull();
    await vi.waitFor(
      async () => expect(await readKeyRecord(STAGING_ID)).toBeUndefined(),
      FLOW
    );
  });

  it('refreshes the plain token once more without a proof when the key cannot be stored after a bound answer', async () => {
    storePlain(60);
    const refreshed = jwtExpiringIn(3600);
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      if (!sentParams(init).has('dpop')) {
        return answer({
          status: 200,
          body: { access_token: refreshed, refresh_token: 'raw-1' },
        });
      }
      idb.failPuts = true;
      return boundAnswer();
    });
    vi.stubGlobal('fetch', fetchMock);

    const token = await settles(buildProvider().getToken());

    const sent = tokenCalls(fetchMock).map(([, init]) => sentParams(init));
    expect(sent).toHaveLength(2);
    expect(sent[0].has('dpop')).toBe(true);
    expect(sent[1].has('dpop')).toBe(false);
    expect(sent[1].get('refresh_token')).toBe('raw-0');
    expect(token).toMatchObject({
      access_token: refreshed,
      refresh_token: 'raw-1',
    });
    expect(readStorage()).toEqual({
      access_token: refreshed,
      refresh_token: 'raw-1',
    });
    expect(await storedKey()).toBeNull();
  });

  it('does not store a bound token that answers a request without a proof', async () => {
    removeLocks();
    storePlain(60);
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = vi.fn().mockResolvedValue(boundAnswer());
    vi.stubGlobal('fetch', fetchMock);

    await settles(
      buildProvider()
        .getToken()
        .catch(() => null)
    );

    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);
  });

  it('does not store a bound token that answers the request sent again without a proof', async () => {
    storePlain(5);
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        answer({ status: 401, body: { message: 'refused' } })
      )
      .mockResolvedValue(boundAnswer());
    vi.stubGlobal('fetch', fetchMock);

    await settles(
      buildProvider()
        .getToken()
        .catch(() => null)
    );

    const sent = tokenCalls(fetchMock).map(([, init]) => sentParams(init));
    expect(sent.map((params) => params.has('dpop'))).toEqual([true, false]);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);
  });

  it('does not upgrade a plain session without the Web Locks API', async () => {
    removeLocks();
    const stillValid = jwtExpiringIn(3600);
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({ access_token: stillValid, refresh_token: 'raw-0' })
    );
    const fetchMock = vi.fn().mockResolvedValue(boundAnswer());
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(token.access_token).toBe(stillValid);
  });

  it('refreshes a plain session near expiry without a proof without the Web Locks API', async () => {
    removeLocks();
    await storeNewKey();
    storePlain(60);
    const fetchMock = vi.fn().mockResolvedValue(plainAnswer());
    vi.stubGlobal('fetch', fetchMock);

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(token.refresh_token).toBe('raw-1');
  });

  it('signs in with plain tokens without the Web Locks API', async () => {
    removeLocks();
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(plainAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentParams(fetchMock.mock.calls[0][1]).has('dpop')).toBe(false);
    expect(readStorage()).toEqual({
      access_token: expect.any(String),
      refresh_token: 'raw-1',
    });
    expect(await storedKey()).toBeNull();
    expect(await readKeyRecord(STAGING_ID)).toBeUndefined();
  });
});

describe('the sign-in key waits in a staging record', () => {
  let idb: ReturnType<typeof fakeIndexedDB>;

  beforeEach(() => {
    idb = fakeIndexedDB();
    vi.stubGlobal('indexedDB', idb);
  });

  const plainAnswer = () =>
    answer({
      status: 200,
      body: { access_token: 'access', refresh_token: 'raw-refresh' },
    });

  const signInTwiceWithPlainTokens = async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValue(plainAnswer());

    for (let attempt = 0; attempt < 2; attempt++) {
      localStorage.removeItem(AUTH_TOKEN_KEY);
      localStorage.setItem(
        PKCE_STORAGE_KEY,
        JSON.stringify({
          code_verifier: 'verifier',
          state: 'state',
          client_id: CLIENT_ID,
          identity_api_url: IDENTITY,
        })
      );
      vi.mocked(window.location.reload).mockClear();
      const { unmount } = signIn();

      await vi.waitFor(
        () => expect(window.location.reload).toHaveBeenCalled(),
        FLOW
      );
      unmount();
      expect(sentParams(fetchMock.mock.calls[attempt][1]).has('dpop')).toBe(
        false
      );
      expect(readStorage()).toEqual({
        access_token: 'access',
        refresh_token: 'raw-refresh',
      });
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  };

  it('signs in with plain tokens, every time, when the store takes no writes', async () => {
    idb.failPuts = true;
    await signInTwiceWithPlainTokens();
  });

  it("signs in with plain tokens, every time, when the project's key record cannot be read", async () => {
    idb.failGetsOf = CLIENT_ID;
    await signInTwiceWithPlainTokens();
  });

  it('leaves no staging record after a bound sign-in', async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    expect(await readKeyRecord(STAGING_ID)).toBeUndefined();
    expect(await storedKey()).not.toBeNull();
  });

  it('leaves no staging record and the key untouched after a failed exchange', async () => {
    const existing = await storeNewKey();
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(
      answer({ status: 403, body: { message: 'no access' } })
    );
    sessionStorage.setItem(ACCOUNT_SELECTION_KEY, String(Date.now()));

    const { result } = signIn();

    await vi.waitFor(() => expect(result.current.status).toBe('failed'), FLOW);
    expect(sentParams(fetchMock.mock.calls[0][1]).get('dpop')).toBeTruthy();
    await vi.waitFor(
      async () => expect(await readKeyRecord(STAGING_ID)).toBeUndefined(),
      FLOW
    );
    expect(await storedKey()).toBe(existing);
  });

  it('leaves no staging record when identity answers with plain tokens', async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(plainAnswer());

    signIn();

    await vi.waitFor(
      () => expect(window.location.reload).toHaveBeenCalled(),
      FLOW
    );
    await vi.waitFor(
      async () => expect(await readKeyRecord(STAGING_ID)).toBeUndefined(),
      FLOW
    );
    expect(await storedKey()).toBeNull();
  });

  // fails the session write; `meanwhile` runs just before it fails. Put back
  // by hand: happy-dom's localStorage ignores how restoreAllMocks undoes a spy.
  const failSessionWrite = (meanwhile = () => {}) => {
    const original = localStorage.setItem;
    const setItem = original.bind(localStorage);
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      if (key === AUTH_TOKEN_KEY) {
        meanwhile();
        throw new Error('the quota is used up');
      }
      setItem(key, value);
    });
    onTestFinished(() => {
      Object.defineProperty(localStorage, 'setItem', {
        value: original,
        configurable: true,
        writable: true,
      });
    });
  };

  it('puts the previous key back when the session cannot be written', async () => {
    const previous = await storeNewKey();
    storeBound('tcr1.existing', 'tcn1.existing', 'sid-a');
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());
    failSessionWrite();

    const { result } = signIn();

    await vi.waitFor(
      () =>
        expect(result.current).toEqual({
          status: 'failed',
          message: LOGIN_FAILED_MESSAGE,
        }),
      FLOW
    );
    expect(await storedKey()).toBe(previous);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);
    expect(window.location.reload).not.toHaveBeenCalled();
  });

  it("leaves another sign-in's newer key alone when the session cannot be written", async () => {
    await storeNewKey();
    const newer = await p256(false);
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());
    let planted: Promise<void> | undefined;
    failSessionWrite(() => {
      // another tab stores its key after this sign-in stored its own
      planted = plantKeyRecord(newer);
    });

    const { result } = signIn();

    await vi.waitFor(() => expect(result.current.status).toBe('failed'), FLOW);
    await planted;
    expect(await storedKey()).toBe(newer);
  });

  it('deletes the new key when there was none before and the session cannot be written', async () => {
    const { fetchMock, signIn } = prepareSignIn();
    fetchMock.mockResolvedValueOnce(boundAnswer());
    failSessionWrite();

    const { result } = signIn();

    await vi.waitFor(() => expect(result.current.status).toBe('failed'), FLOW);
    expect(await storedKey()).toBeNull();
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBeNull();
  });

  it('puts the previous key back when an upgraded session cannot be written', async () => {
    const previous = await storeNewKey();
    const stillValid = jwtExpiringIn(3600);
    localStorage.setItem(
      AUTH_TOKEN_KEY,
      JSON.stringify({ access_token: stillValid, refresh_token: 'raw-0' })
    );
    const before = localStorage.getItem(AUTH_TOKEN_KEY);
    const fetchMock = vi.fn().mockResolvedValue(boundAnswer());
    vi.stubGlobal('fetch', fetchMock);
    failSessionWrite();

    const token = await buildProvider().getToken();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(token.access_token).toBe(stillValid);
    expect(await storedKey()).toBe(previous);
    expect(localStorage.getItem(AUTH_TOKEN_KEY)).toBe(before);
    expect(await readKeyRecord(STAGING_ID)).toBeUndefined();
  });

  it('deletes the staging record on logout', async () => {
    await plantKeyRecord(await p256(false), STAGING_ID);

    await buildProvider().logout();

    expect(await readKeyRecord(STAGING_ID)).toBeUndefined();
  });
});
