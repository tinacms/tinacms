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
export const tokenEndpoint = (identityApiUrl: string) =>
  `${identityApiUrl.replace(/\/+$/, '')}/oauth/token`;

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

const withStore = async <T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => Promise<T>
): Promise<T> => {
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  const db = await settle(open);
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

/**
 * A new signing key for a sign-in, kept in memory only: it is stored with
 * storeKeyPair once identity has bound a token to it. Null when WebCrypto or
 * IndexedDB is missing, or when the store cannot be read, since a key that
 * cannot be kept is no use to bind a token to.
 */
export async function newSigningKey(
  clientId: string
): Promise<CryptoKeyPair | null> {
  if (!keyStoreSupported() || (await findKeyPair(clientId)) === 'failed') {
    return null;
  }
  try {
    return await newKeyPair();
  } catch {
    return null;
  }
}

/**
 * Stores a key over whatever record the store held for the project, so a key
 * put there earlier is never the one a new sign-in is bound to. False when it
 * could not be stored.
 */
export async function storeKeyPair(
  clientId: string,
  keyPair: CryptoKeyPair
): Promise<boolean> {
  if (!keyStoreSupported()) {
    return false;
  }
  try {
    await withStore('readwrite', (store) =>
      settle(store.put(keyPair, clientId))
    );
    return true;
  } catch {
    return false;
  }
}

export async function deleteKeyPair(clientId: string): Promise<void> {
  if (!keyStoreSupported()) {
    return;
  }
  try {
    await withStore('readwrite', (store) => settle(store.delete(clientId)));
  } catch {
    // nothing left to protect if the store cannot be opened
  }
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

/**
 * A DPoP-shaped proof (RFC 9449) for a POST to `htu`, or null when signing fails.
 */
export async function createProof(
  keyPair: CryptoKeyPair,
  htu: string,
  nonce?: string
): Promise<string | null> {
  try {
    const { x, y } = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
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
