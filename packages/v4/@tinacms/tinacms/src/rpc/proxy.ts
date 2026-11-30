// The client half of the capability RPC (ADR-007). It is a typed Proxy that turns
// `server.media.upload(input)` into one POST. The types cross through an `import type`,
// which the compiler erases, so no server code and no secret reaches the browser. This
// file runs in the browser, and it must not import from ../server or from ./handler.

import {
  type ContentFieldErrors,
  parseFieldErrors,
} from '../core/content/contract';
import { hasErrorBrand } from '../core/error-brand';

export const DEFAULT_RPC_URL = '/api/tina';

// `hooks`, `validators`, `resolveBranch`, `searchIndex` and `routes` are reserved keys of a segment, which never route.
export type RpcProxy<TSegments> = {
  [Namespace in keyof TSegments]: {
    [Op in Exclude<
      keyof TSegments[Namespace],
      'hooks' | 'validators' | 'resolveBranch' | 'searchIndex' | 'routes'
    >]: TSegments[Namespace][Op] extends (
      ...args: infer TArgs
    ) => Promise<infer TResult>
      ? (...args: TArgs) => Promise<TResult>
      : never;
  };
};

const RPC_ERROR_BRAND: unique symbol = Symbol.for('tinacms.error.rpc');

export class RpcError extends Error {
  readonly [RPC_ERROR_BRAND] = true;

  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fieldErrors?: ContentFieldErrors
  ) {
    super(message);
    this.name = 'RpcError';
  }
}

export interface RpcClientConfig {
  url: string;
  // The session credential is a bearer token, and the transport attaches it
  // (ADR-023 §4). Without it, in local development with no auth, a request carries no
  // credential, and only a publicOp answers.
  getToken?: () =>
    | string
    | null
    | undefined
    | Promise<string | null | undefined>;
  fetch?: typeof fetch;
}

// The two levels of the proxy match the two levels of the call. There is no cache. Every
// read of a property leads to a network call, and no caller can depend on the identity of
// a property.
export const createRpcClient = <TSegments>(
  config: RpcClientConfig
): RpcProxy<TSegments> =>
  new Proxy(
    {},
    {
      get: (_target, namespace) =>
        isReservedProxyKey(namespace)
          ? undefined
          : createNamespaceProxy(config, namespace),
    }
  ) as RpcProxy<TSegments>;

// A get trap sees every read of a property, and not the operation calls alone. Await
// reads `then`, and console/inspector code reads `toString`, `valueOf`, and `toJSON`.
// Each must read as absent, or `await client.media` hangs and an inspector call sends
// an unwanted POST.
export const isRpcError = (value: unknown): value is RpcError =>
  hasErrorBrand(value, RPC_ERROR_BRAND);

const RESERVED_PROXY_KEYS: ReadonlySet<string> = new Set([
  'then',
  'toString',
  'valueOf',
  'toJSON',
]);
const isReservedProxyKey = (
  key: string | symbol
): key is symbol | 'then' | 'toString' | 'valueOf' | 'toJSON' =>
  typeof key === 'symbol' || RESERVED_PROXY_KEYS.has(key);

const createNamespaceProxy = (config: RpcClientConfig, namespace: string) =>
  new Proxy(
    {},
    {
      get: (_ops, opName) =>
        isReservedProxyKey(opName)
          ? undefined
          : (input: unknown): Promise<unknown> =>
              postOp(config, namespace, opName, input),
    }
  );

const postOp = async (
  config: RpcClientConfig,
  namespace: string,
  opName: string,
  input: unknown
): Promise<unknown> => {
  const fetchImpl = config.fetch ?? fetch;
  const token = await config.getToken?.();
  const response = await fetchImpl(`${config.url}/${namespace}/${opName}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: input === undefined ? undefined : JSON.stringify(input),
  });
  return unwrapRpcResponse(response, namespace, opName);
};

// A 2xx that is not JSON is not a result. An SSO interstitial or a proxy's own page
// comes back with 200, and parsing it as "null" would resolve the call as an empty
// success — the caller then writes that absence into the UI as though it were data.
const unwrapRpcResponse = async (
  response: Response,
  namespace: string,
  opName: string
): Promise<unknown> => {
  const mimeEssence = response.headers
    .get('content-type')
    ?.replace(/;.*/, '')
    .trim()
    .toLowerCase();
  if (response.ok) {
    if (mimeEssence !== 'application/json') {
      throw new RpcError(
        response.status,
        'rpc-not-json',
        `RPC ${namespace}/${opName} returned ${response.status} but not JSON.`
      );
    }
    return response.json().catch(() => {
      throw new RpcError(
        response.status,
        'rpc-not-json',
        `RPC ${namespace}/${opName} returned ${response.status} with a body that is not JSON.`
      );
    });
  }
  const payload = await response.json().catch(() => null);
  const error = (
    payload as {
      error?: { code?: string; message?: string; fieldErrors?: unknown };
    }
  )?.error;
  throw new RpcError(
    response.status,
    error?.code ?? 'rpc-failed',
    error?.message ?? `RPC ${namespace}/${opName} failed (${response.status}).`,
    parseFieldErrors(error?.fieldErrors)
  );
};
