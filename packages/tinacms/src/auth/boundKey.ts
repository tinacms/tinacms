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

/**
 * The token endpoint, the same URL whether or not identityApiUrl ends in a
 * slash. Only the token URL is built this way; other identity URLs are not.
 */
export const tokenEndpoint = (identityApiUrl: string) => {
  // A loop, not /\/+$/: that regex takes quadratic time on a long run of slashes.
  let end = identityApiUrl.length;
  while (end > 0 && identityApiUrl[end - 1] === '/') {
    end--;
  }
  return `${identityApiUrl.slice(0, end)}/oauth/token`;
};

// Filters junk out of the key store: only a non-extractable P-256 key pair
// whose private key may sign is used; anything else counts as no key. This
// does not show who made the key: one imported as non-extractable passes.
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
  const db = await settle(open);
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
    const result = await run(tx.objectStore(STORE));
    await done;
    return result;
  } finally {
    db.close();
  }
};

/**
 * The project's non-extractable signing key, or null when there is none or
 * WebCrypto/IndexedDB is missing or fails. With `create`, a missing key is
 * generated and stored in the same transaction that looked for it, so tabs
 * racing to create one all end up with the same key.
 */
export async function loadKeyPair(
  clientId: string,
  create: boolean
): Promise<CryptoKeyPair | null> {
  if (!keyStoreSupported()) {
    return null;
  }
  try {
    const fresh = create ? await newKeyPair() : null;
    return await withStore(create ? 'readwrite' : 'readonly', async (store) => {
      const existing = await settle<unknown>(store.get(clientId));
      if (isUsableKeyPair(existing)) {
        return existing;
      }
      if (!fresh) {
        return null;
      }
      await settle(store.put(fresh, clientId));
      return fresh;
    });
  } catch {
    return null;
  }
}

/**
 * The project's signing key for a stored bound token. 'missing' means the key
 * store was read and holds no key (or WebCrypto/IndexedDB is not there at
 * all); 'failed' means the store could not be read, which says nothing about
 * whether the key still exists.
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

// Where a sign-in's key waits until identity binds a token to it. Never read
// as a key: it only proves, before the code is sent, that the store takes writes.
// TinaCloud client IDs are UUIDs, so this can never be another project's ID.
const stagingId = (clientId: string) => `${clientId}:pending`;

// Best-effort: a failure here never changes the outcome of a sign-in.
const writeQuietly = async (
  write: (store: IDBObjectStore) => Promise<unknown>
) => {
  try {
    await withStore('readwrite', write);
  } catch {
    // nothing to do: the record stays as it was
  }
};

/**
 * A new signing key for a sign-in. It is written only to a staging record, so
 * the project's key is untouched until storeKeyPair; the same transaction
 * reads the project's record, as storeKeyPair will. Null when WebCrypto or
 * IndexedDB is missing or the store cannot be read and written: a key that
 * cannot be kept is no use to bind to.
 */
export async function newSigningKey(
  clientId: string
): Promise<CryptoKeyPair | null> {
  if (!keyStoreSupported()) {
    return null;
  }
  try {
    const fresh = await newKeyPair();
    await withStore('readwrite', async (store) => {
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

/**
 * Stores a key over whatever record the store held for the project, so a key
 * put there earlier is never the one a new sign-in is bound to, and drops the
 * staging record. Returns the record it replaced (undefined for none), for
 * restoreKeyRecord; null when it could not be stored.
 */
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
 * Puts back the record storeKeyPair replaced, or deletes the key it stored
 * when there was none, but only while the project's record is still `ours`.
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

/** A random id for one sign-in, stored next to its bound refresh token. */
export const newSessionId = () =>
  base64url(crypto.getRandomValues(new Uint8Array(16)));

const encodeJson = (value: unknown) =>
  base64url(new TextEncoder().encode(JSON.stringify(value)));

// The public key's point, as it goes into a proof's jwk.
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
