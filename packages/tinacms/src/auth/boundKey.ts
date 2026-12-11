const DB_NAME = 'tinacms-auth';
const STORE = 'keys';
const KEY_ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGN_ALGORITHM = { name: 'ECDSA', hash: 'SHA-256' } as const;

export const isBoundToken = (token: unknown): token is string =>
  typeof token === 'string' && token.startsWith('tcr1.');

const keyStoreSupported = () =>
  typeof indexedDB !== 'undefined' &&
  typeof crypto !== 'undefined' &&
  !!crypto.subtle;

export const tokenEndpoint = (identityApiUrl: string) => {
  // A loop, not /\/+$/: that regex takes quadratic time on a long run of slashes.
  let end = identityApiUrl.length;
  while (end > 0 && identityApiUrl[end - 1] === '/') {
    end--;
  }
  return `${identityApiUrl.slice(0, end)}/oauth/token`;
};

// This does not show who made the key: one imported as non-extractable passes.
const isUsableKeyPair = (record: unknown): record is CryptoKeyPair => {
  if (typeof CryptoKey === 'undefined' || !record) {
    return false;
  }
  const { privateKey, publicKey } = record as Partial<CryptoKeyPair>;
  if (!(privateKey instanceof CryptoKey) || !(publicKey instanceof CryptoKey)) {
    return false;
  }
  const algorithm = privateKey.algorithm as EcKeyAlgorithm;
  return (
    privateKey.type === 'private' &&
    publicKey.type === 'public' &&
    privateKey.extractable === false &&
    Array.isArray(privateKey.usages) &&
    privateKey.usages.includes('sign') &&
    algorithm?.name === 'ECDSA' &&
    algorithm.namedCurve === 'P-256'
  );
};

const newKeyPair = () =>
  crypto.subtle.generateKey(KEY_ALGORITHM, false, ['sign', 'verify']);

const STORE_TIMEOUT_MS = 3000;

// A store that never answers would hold the session lock until the tab
// closes: give up and count it as a failure.
const inTime = <T>(work: Promise<T>, whenLate: (value: T) => void = () => {}) =>
  new Promise<T>((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('The key store did not answer in time'));
    }, STORE_TIMEOUT_MS);
    work.then(
      (value) => {
        clearTimeout(timer);
        if (expired) {
          whenLate(value);
        } else {
          resolve(value);
        }
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });

const settle = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const openDatabase = async (version?: number) => {
  const open =
    version === undefined
      ? indexedDB.open(DB_NAME)
      : indexedDB.open(DB_NAME, version);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(STORE)) {
      open.result.createObjectStore(STORE);
    }
  };
  const db = await inTime(settle(open), (late) => late.close());
  // another tab may need to upgrade the database to add the store
  db.onversionchange = () => db.close();
  return db;
};

const openKeyDatabase = async () => {
  const db = await openDatabase();
  if (db.objectStoreNames.contains(STORE)) {
    return db;
  }
  db.close();
  return openDatabase(db.version + 1);
};

const withStore = async <T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>
): Promise<T> => {
  const db = await openKeyDatabase();
  try {
    const tx = db.transaction(STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
    // a failed request rejects `run` first; the transaction's own failure
    // that follows must not surface as an unhandled rejection
    done.catch(() => {});
    const complete = (async () => {
      const result = await run(tx.objectStore(STORE));
      await done;
      return result;
    })();
    try {
      return await inTime(complete);
    } catch (e) {
      try {
        tx.abort();
      } catch {
        // too late to abort: the commit under way decides whether it was stored
        return await inTime(complete);
      }
      throw e;
    }
  } finally {
    db.close();
  }
};

const sessionLocks = () =>
  typeof navigator === 'undefined' ? undefined : navigator.locks;

export const canBindTokens = () => keyStoreSupported() && !!sessionLocks();

// Held while a key and the token bound to it are stored, and while a bound
// token is refreshed, so another tab cannot store its own pair or send the
// same token in between.
export const withSessionLock = async <T>(
  clientId: string,
  run: () => Promise<T>,
  withoutLock: () => T | Promise<T>,
  onBusy?: () => void
): Promise<T> => {
  const locks = sessionLocks();
  if (!locks) {
    return withoutLock();
  }
  const name = `tinacms-auth-session:${clientId}`;
  if (onBusy) {
    const free = await locks.request(
      name,
      { ifAvailable: true },
      async (lock) => (lock ? { result: await run() } : null)
    );
    if (free) {
      return free.result;
    }
    onBusy();
  }
  return locks.request(name, run);
};

/**
 * 'missing': the store was read and holds no key. 'failed': the store could
 * not be read, which says nothing about whether the key still exists.
 */
export async function findKeyPair(
  clientId: string
): Promise<CryptoKeyPair | 'missing' | 'failed'> {
  if (!keyStoreSupported()) {
    return 'missing';
  }
  try {
    const existing = await withStore('readonly', (store) =>
      settle<unknown>(store.get(clientId))
    );
    return isUsableKeyPair(existing) ? existing : 'missing';
  } catch {
    return 'failed';
  }
}

// Never read as a key. Client IDs are UUIDs, so this is never another
// project's ID.
const stagingId = (clientId: string) => `${clientId}:pending`;

const writeQuietly = async (
  write: (store: IDBObjectStore) => Promise<unknown>
) => {
  try {
    await withStore('readwrite', write);
  } catch {
    // nothing to do: the record stays as it was
  }
};

export async function newSigningKey(
  clientId: string
): Promise<CryptoKeyPair | null> {
  if (!keyStoreSupported()) {
    return null;
  }
  try {
    const fresh = await newKeyPair();
    await withStore('readwrite', async (store) => {
      // storeKeyPair reads this record later: if it cannot be read, fail now,
      // before anything is sent
      await settle(store.get(clientId));
      await settle(store.put(fresh, stagingId(clientId)));
    });
    return fresh;
  } catch {
    return null;
  }
}

export const discardSigningKey = (clientId: string) =>
  keyStoreSupported()
    ? writeQuietly((store) => settle(store.delete(stagingId(clientId))))
    : Promise.resolve();

// Overwrites the project's record: a key already in the store may be known to
// someone else, so a sign-in is never bound to it.
export async function storeKeyPair(
  clientId: string,
  keyPair: CryptoKeyPair
): Promise<{ previous: unknown } | null> {
  if (!keyStoreSupported()) {
    return null;
  }
  try {
    return await withStore('readwrite', async (store) => {
      const previous = await settle<unknown>(store.get(clientId));
      await settle(store.put(keyPair, clientId));
      await settle(store.delete(stagingId(clientId)));
      return { previous };
    });
  } catch {
    return null;
  }
}

/**
 * Best-effort and not atomic: WebCrypto cannot be awaited inside an IndexedDB
 * transaction, so the record is read in one transaction, compared outside it
 * and written in a second; another tab may write in between.
 */
export async function restoreKeyRecord(
  clientId: string,
  ours: CryptoKeyPair,
  previous: unknown
): Promise<void> {
  if (!keyStoreSupported()) {
    return;
  }
  try {
    const current = await withStore('readonly', (store) =>
      settle<unknown>(store.get(clientId))
    );
    if (!isUsableKeyPair(current)) {
      return;
    }
    const [mine, stored] = await Promise.all([
      publicPoint(ours.publicKey),
      publicPoint(current.publicKey),
    ]);
    if (mine.x !== stored.x || mine.y !== stored.y) {
      return; // another sign-in stored its key since: leave it
    }
  } catch {
    return;
  }
  await writeQuietly((store) =>
    settle(
      previous === undefined
        ? store.delete(clientId)
        : store.put(previous, clientId)
    )
  );
}

export async function deleteKeyPair(clientId: string): Promise<void> {
  if (!keyStoreSupported()) {
    return;
  }
  await writeQuietly(async (store) => {
    await settle(store.delete(clientId));
    await settle(store.delete(stagingId(clientId)));
  });
}

const base64url = (bytes: Uint8Array) => {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};

export const newSessionId = () =>
  base64url(crypto.getRandomValues(new Uint8Array(16)));

const encodeJson = (value: unknown) =>
  base64url(new TextEncoder().encode(JSON.stringify(value)));

const publicPoint = async (publicKey: CryptoKey) => {
  const { x, y } = await crypto.subtle.exportKey('jwk', publicKey);
  return { x, y };
};

/**
 * A DPoP-shaped proof (RFC 9449) for a POST to `htu`, or null when signing fails.
 */
export async function createProof(
  keyPair: CryptoKeyPair,
  htu: string,
  nonce?: string
): Promise<string | null> {
  try {
    const { x, y } = await publicPoint(keyPair.publicKey);
    const header = {
      typ: 'dpop+jwt',
      alg: 'ES256',
      jwk: { kty: 'EC', crv: 'P-256', x, y },
    };
    const payload = {
      htm: 'POST',
      htu,
      iat: Math.floor(Date.now() / 1000),
      jti: base64url(crypto.getRandomValues(new Uint8Array(16))),
      ...(nonce ? { nonce } : {}),
    };
    const signingInput = `${encodeJson(header)}.${encodeJson(payload)}`;
    const signature = await crypto.subtle.sign(
      SIGN_ALGORITHM,
      keyPair.privateKey,
      new TextEncoder().encode(signingInput)
    );
    return `${signingInput}.${base64url(new Uint8Array(signature))}`;
  } catch {
    return null;
  }
}
