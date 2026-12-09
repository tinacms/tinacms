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
    const fresh = create
      ? await crypto.subtle.generateKey(KEY_ALGORITHM, false, [
          'sign',
          'verify',
        ])
      : null;
    return await withStore(create ? 'readwrite' : 'readonly', async (store) => {
      const existing = await settle<CryptoKeyPair | undefined>(
        store.get(clientId)
      );
      if (existing?.privateKey && existing.publicKey) {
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
      settle<CryptoKeyPair | undefined>(store.get(clientId))
    );
    return existing?.privateKey && existing.publicKey ? existing : 'missing';
  } catch {
    return 'failed';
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
