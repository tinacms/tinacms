// The capability RPC transport (ADR-007 and ADR-008). Every server segment composes into
// one handler that takes a Request and returns a Response, and the adapters mount that
// handler. It carries JSON only. Binary data belongs to the media capability (ADR-022).
// A codec for richer JSON is still an open question (ADR-007).

import type { TinaSchema } from '../config';
import { bearerTokenOf } from '../core/auth/bearer';
import {
  CONTENT_CREATE_PERMISSION,
  CONTENT_SAVE_PERMISSION,
  ProviderRefusalError,
} from '../core/content/contract';
import {
  type ServerHookRegistry,
  type ServerSaveConfig,
  createServerHookRegistry,
  createServerSave,
} from '../core/form/server-hooks';
import { storedHelpersOf } from '../core/form/server-validation';
import { invariant } from '../core/invariant';
import { customValidatorNamesOf } from '../core/validator/registry';
import {
  type ServerValidatorRegistry,
  createServerValidatorRegistry,
} from '../core/validator/server-registry';
import { capabilityMountsFor, capabilityProvider } from '../core/mount';
import {
  REGISTRY_CONFLICTS,
  type RegistryConflict,
  composeOverridableRegistry,
} from '../core/overridable-registry';
import {
  AUTH_CAPABILITY,
  type PluginManifest,
  isSingletonSliceCapability,
} from '../core/plugin';
import {
  RESERVED_ROUTE_NAMES,
  type RouteContext,
  type RouteHandler,
} from '../core/route/contract';
import {
  SEARCH_INDEX_MEMBERS,
  type SearchIndexProvider,
} from '../core/search/index-contract';
import {
  initializePlugins,
  resolveServerSegments,
  validateCapabilityGraph,
} from '../core/resolve';
import {
  type AuthTransportHooks,
  DEFAULT_ROLE_PERMISSIONS,
  type ResolvedServerSegment,
  type ServerOp,
  type ServerSegment,
  type Session,
  requestContext,
} from '../server';
import { isPublicRoute, opMeta, requiringPermissions } from '../server/op-meta';
import {
  type ServerRuntime,
  requestContextStorage,
  serverRuntimeStorage,
} from '../server/runtime-storage';
import { errorResponse, toErrorResponse } from './error-response';
import { createRpcClient } from './proxy';
import {
  SESSION_NAMESPACE,
  SESSION_PERMISSIONS_OP,
} from './session-permissions';

export type RpcHandler = ((request: Request) => Promise<Response>) & {
  // Tear the composed plugins down. A host that replaces a handler instead of ending
  // with the process calls this on the old one, so every onInit keeps its onDestroy.
  destroy: () => Promise<void>;
};

export interface RpcHandlerConfig {
  plugins: PluginManifest[];
  // The config's `rpcUrl`: where the adapter mounted this handler. Without it the
  // route is the last two segments of the path, so any prefix reaches an operation and
  // a proxy rule keyed on an exact path does not hold. Set it to pin the route.
  rpcUrl?: string;
  // The collections, so a content save runs the validators and the server hooks
  // each one lists. Required once a plugin registers a server hook or a custom validator.
  schema?: TinaSchema;
}

type RouteHandlers = ReadonlyMap<string, RouteHandler>;

interface ComposedServer {
  runtime: ServerRuntime;
  routes: RouteHandlers;
}

// The composition runs once, at the first request. A failed composition leaves the
// cache, so the next request tries again.
export const createRpcHandler = ({
  plugins,
  rpcUrl,
  schema,
}: RpcHandlerConfig): RpcHandler => {
  let runtimePromise: Promise<ComposedServer> | null = null;
  const pinnedMount = rpcUrl === undefined ? undefined : mountSegmentsOf(rpcUrl);
  const routeNames = routeNamesOf(plugins);
  // The composition and the teardown of this handler run in one sequence. destroy()
  // clears the cache before its onDestroy hooks finish, so a request arriving during a
  // teardown composes again — and without this it would run onInit while onDestroy was
  // still running. TinaProvider serialises the same pair on the client.
  let lifecycleTurn: Promise<void> = Promise.resolve();

  // Compose after the current turn, and become the next one, so a destroy that arrives
  // mid-composition tears down what this composition initialized.
  const composeAfterCurrentTurn = (): Promise<ComposedServer> => {
    const composing = lifecycleTurn.then(() =>
      composeServerRuntime(plugins, schema)
    );
    lifecycleTurn = composing.then(
      () => undefined,
      () => undefined
    );
    const composed: Promise<ComposedServer> = composing.catch((cause) => {
      if (runtimePromise === composed) runtimePromise = null;
      throw cause;
    });
    return composed;
  };

  const composedServer = async (): Promise<ComposedServer | Response> => {
    runtimePromise ??= composeAfterCurrentTurn();
    try {
      return await runtimePromise;
    } catch (cause) {
      console.error('[tinacms] RPC server runtime failed to compose:', cause);
      return errorResponse(
        500,
        'runtime-compose-failed',
        'Server runtime failed to compose.'
      );
    }
  };

  const handler = async (request: Request): Promise<Response> => {
    // A server segment route matches on the manifests alone (ADR-007), so a
    // request to an unknown path still composes nothing.
    const matched = routeMatchOf(request, pinnedMount, routeNames);
    if (matched) {
      const { name: routeName, mount } = matched;
      const composed = await composedServer();
      if (composed instanceof Response) return composed;
      const routeHandler = composed.routes.get(routeName);
      if (!routeHandler) {
        return errorResponse(404, 'not-found', `No route "${routeName}".`);
      }
      return serveRoute(routeName, routeHandler, request, composed.runtime, {
        mountUrl: `${new URL(request.url).origin}${mountPathOf(mount)}`,
        authorizationServer: authorizationServerOf(plugins),
        contentProvider: capabilityProvider(plugins, 'content')?.name,
        auth: composed.runtime.authHooks ? 'session' : 'none',
        schema,
        // Op calls carry only the bearer token, so a session read from
        // anything else would refuse every op.
        as: async (routeRequest) => {
          const token = bearerTokenOf(routeRequest);
          if (!token) return null;
          const session =
            await composed.runtime.authHooks?.getSession(routeRequest);
          return session ? { session, token } : null;
        },
        dispatch: (opRequest) => handler(opRequest),
      });
    }

    // The route is settled before the runtime composes. Composing imports every
    // plugin's server segment and runs its onInit, and a failed compose is not cached
    // — so an unauthenticated GET would start that work again on every request.
    const refusal = refusalOf(request);
    if (refusal) return refusal;
    const route = routeOf(request, rpcUrl);
    if (!route) {
      return errorResponse(404, 'not-found', 'Expected …/<capability>/<op>.');
    }

    const composed = await composedServer();
    if (composed instanceof Response) return composed;
    return dispatch(composed.runtime, request, route);
  };

  handler.destroy = async () => {
    const composed = runtimePromise;
    runtimePromise = null;
    const currentTurn = lifecycleTurn;
    // Nothing composed, or a composition that failed: there is no initialized plugin
    // to tear down, and that failure already reached the request that triggered it. A
    // failed onDestroy is another matter — it leaves a handle open — so it is logged
    // here, as initializePlugins logs the teardown that rolls back a failed init.
    lifecycleTurn = (async () => {
      await currentTurn;
      const server = await composed?.catch(() => null);
      await server?.runtime.destroy();
    })().catch((cause) => {
      console.error('[tinacms] RPC plugin teardown failed:', cause);
    });
    await lifecycleTurn;
  };

  return handler;
};

const composeServerSegments = async (
  plugins: PluginManifest[]
): Promise<
  Omit<ServerRuntime, 'destroy' | 'collections'> & {
    hooks: ServerHookRegistry;
    validators: ServerValidatorRegistry;
    stored: ReturnType<typeof storedHelpersOf>;
    routes: RouteHandlers;
  }
> => {
  validateCapabilityGraph(plugins);
  const resolved = await resolveServerSegments(plugins);
  const routes = claimRoutes(plugins, resolved);
  const hooks = createServerHookRegistry(plugins, resolved);
  const validators = createServerValidatorRegistry(plugins, resolved);
  const segmentsByNamespace = composeOverridableRegistry(
    resolved.flatMap((segment) =>
      capabilityMountsFor(segment.manifest).map((mount) => ({
        key: mount.namespace,
        value: segment,
        isOverride: mount.isOverride,
      }))
    ),
    serverConflictError
  );
  claimServerHookFactories(segmentsByNamespace);
  checkRouteNames(routes, segmentsByNamespace);
  return {
    routes: new Map(
      [...routes].map(([name, { handler }]) => [name, handler] as const)
    ),
    hooks,
    validators,
    stored: storedHelpersOf(plugins),
    searchIndex: claimSearchIndexProvider(
      segmentsByNamespace,
      capabilityProvider(plugins, 'search')
    ),
    resolveBranch: claimBranchResolver(
      segmentsByNamespace,
      capabilityProvider(plugins, 'content')
    ),
    segmentsByNamespace,
    authHooks: claimAuthTransportHooks(
      segmentsByNamespace,
      capabilityProvider(plugins, AUTH_CAPABILITY)
    ),
    authProvider: capabilityProvider(plugins, AUTH_CAPABILITY)?.name,
  };
};

const composeServerRuntime = async (
  plugins: PluginManifest[],
  schema: TinaSchema | undefined
): Promise<ComposedServer> => {
  const { hooks, validators, stored, routes, ...composed } =
    await composeServerSegments(plugins);
  const { resolveBranch } = composed;
  invariant(
    (hooks.size === 0 && customValidatorNamesOf(plugins).size === 0) || schema,
    'rpc-server-hooks-no-schema',
    'A plugin registers a server hook or a custom validator, but the RPC handler has no `schema`. ' +
      'Pass the config schema to mountHandler so a save runs the validators and the hooks its collection lists.'
  );
  invariant(
    routes.size === 0 || schema,
    'route-needs-schema',
    `A plugin mounts the route ${[...routes.keys()].map((name) => `"${name}"`).join(', ')}, but the RPC handler has no \`schema\`. ` +
      'Pass the config schema to mountHandler.'
  );
  wrapContentSave(
    composed.segmentsByNamespace,
    capabilityProvider(plugins, 'content'),
    {
      hooks,
      validators,
      stored,
      collections: schema?.collections,
      resolveBranch,
    }
  );
  // The init runs last, so a failed composition leaves no initialized plugin behind
  // for the next attempt. The teardown travels on the runtime: a handler that is
  // replaced rather than ending with the process — a dev server re-evaluating its
  // route module — would otherwise run every onInit again with no matching onDestroy.
  const destroy = await initializePlugins(plugins);
  return {
    runtime: { ...composed, collections: schema?.collections ?? [], destroy },
    routes,
  };
};

// Runs no onInit, so a getSession must not depend on state that onInit sets.
const lazyComposedOf = (plugins: PluginManifest[]) => {
  let composing: Promise<ComposedServer> | null = null;
  return (): Promise<ComposedServer> => {
    composing ??= composeServerSegments(plugins).then(
      ({ hooks, validators, stored, routes, ...composed }) => ({
        runtime: { ...composed, collections: [], destroy: async () => {} },
        routes,
      }),
      (cause) => {
        composing = null;
        throw cause;
      }
    );
    return composing;
  };
};

const lazyRuntimeOf = (plugins: PluginManifest[]) => {
  const composedOf = lazyComposedOf(plugins);
  return async (): Promise<ServerRuntime> => (await composedOf()).runtime;
};

// Runs `run` inside a composed runtime with every `onInit` done, then tears it down.
// The CLI uses it, so a provider that calls `use()` works there too.
export const runInServerRuntime = async <T>(
  plugins: PluginManifest[],
  schema: TinaSchema | undefined,
  run: (runtime: ServerRuntime) => Promise<T>
): Promise<T> => {
  const { runtime } = await composeServerRuntime(plugins, schema);
  try {
    return await serverRuntimeStorage.run(runtime, () => run(runtime));
  } finally {
    await runtime.destroy();
  }
};

// The local Data Layer checks its requests through this.
export const createRequestAuthorizer = (plugins: PluginManifest[]) => {
  const runtimeOf = lazyRuntimeOf(plugins);
  return async (
    request: Request,
    permissions: (string | undefined)[]
  ): Promise<Authorization> => {
    const runtime = await runtimeOf();
    return serverRuntimeStorage.run(runtime, () =>
      authorizeRequest(runtime, request, permissions)
    );
  };
};

// The `session/permissions` op for a route outside the handler: the local Data
// Layer's own server answers it with the resolution its gate uses.
export const createSessionPermissionsResponder = (
  plugins: PluginManifest[]
) => {
  const runtimeOf = lazyRuntimeOf(plugins);
  return async (request: Request): Promise<Response> => {
    const runtime = await runtimeOf();
    return serverRuntimeStorage.run(runtime, () =>
      answerSessionPermissions(runtime, request)
    );
  };
};

// Runs code that a route outside the handler serves, such as the local Data
// Layer's save, inside the contexts a dispatched op has, so `use()` and
// `requestContext()` resolve there too.
export const createOpContextRunner = (plugins: PluginManifest[]) => {
  const runtimeOf = lazyRuntimeOf(plugins);
  return async <T>(
    request: Request,
    session: Session | null,
    run: () => Promise<T>
  ): Promise<T> => {
    const runtime = await runtimeOf();
    return serverRuntimeStorage.run(runtime, () =>
      requestContextStorage.run(
        { request, session, authProvider: runtime.authProvider },
        run
      )
    );
  };
};

// The reserved `hooks`, `validators` and `routes` keys hold factories and route
// handlers, not ops, so they never route. A plugin whose segment holds only
// routes mounts no op namespace.
const claimServerHookFactories = (
  segmentsByNamespace: Map<string, ResolvedServerSegment>
): void => {
  for (const [namespace, segment] of segmentsByNamespace) {
    const { hooks, validators, routes, ...routableOps } = segment.ops;
    if (
      segment.manifest.routes?.length &&
      Object.keys(routableOps).length === 0 &&
      !isSingletonSliceCapability(namespace)
    ) {
      segmentsByNamespace.delete(namespace);
      continue;
    }
    segmentsByNamespace.set(namespace, { ...segment, ops: routableOps });
  }
};

// The unreserved characters of a URL path segment (RFC 3986 §2.3).
const ROUTE_NAME = /^[A-Za-z0-9._~-]+$/;

interface ClaimedRoute {
  plugin: string;
  handler: RouteHandler;
}

// ADR-007, Server segment routes: the manifest lists the names, and the server
// segment holds one `publicRoute()` handler for each.
const claimRoutes = (
  plugins: PluginManifest[],
  resolved: ResolvedServerSegment[]
): Map<string, ClaimedRoute> => {
  const claimed = new Map<string, ClaimedRoute>();
  for (const manifest of plugins) {
    invariant(
      !manifest.routes?.length || manifest.server,
      'route-no-server',
      `Plugin "${manifest.name}" lists routes but has no server segment.`
    );
  }
  for (const { manifest, ops } of resolved) {
    const listed = manifest.routes ?? [];
    const handlers: Record<string, unknown> = ops.routes ?? {};
    for (const name of Object.keys(handlers)) {
      invariant(
        listed.includes(name),
        'route-not-listed',
        `Plugin "${manifest.name}" has a handler for the route "${name}", but its manifest does not list it in \`routes\`.`
      );
    }
    for (const name of listed) {
      invariant(
        ROUTE_NAME.test(name) && name !== '.' && name !== '..',
        'route-name-invalid',
        `Plugin "${manifest.name}" lists the route ${JSON.stringify(name)}. A route name is one path segment of letters, digits, "-", ".", "_" or "~".`
      );
      const handler = Object.hasOwn(handlers, name)
        ? handlers[name]
        : undefined;
      invariant(
        handler !== undefined,
        'route-no-handler',
        `Plugin "${manifest.name}" lists the route "${name}", but its server segment has no handler for it.`
      );
      invariant(
        isPublicRoute(handler),
        'route-not-public',
        `Plugin "${manifest.name}" has a handler for the route "${name}" that is not wrapped in \`publicRoute()\`.`
      );
      const owner = claimed.get(name);
      invariant(
        !owner,
        'route-conflict',
        `Plugins "${owner?.plugin}" and "${manifest.name}" both list the route "${name}".`
      );
      claimed.set(name, { plugin: manifest.name, handler });
    }
  }
  return claimed;
};

const checkRouteNames = (
  routes: ReadonlyMap<string, ClaimedRoute>,
  segmentsByNamespace: ReadonlyMap<string, ResolvedServerSegment>
): void => {
  for (const [name, { plugin }] of routes) {
    const owner = isSingletonSliceCapability(name)
      ? `the "${name}" capability`
      : RESERVED_ROUTE_NAMES.includes(name)
        ? 'the core session ops'
        : segmentsByNamespace.has(name)
          ? `plugin "${segmentsByNamespace.get(name)?.manifest.name}"`
          : undefined;
    invariant(
      owner === undefined,
      'route-name-taken',
      `Plugin "${plugin}" lists the route "${name}", but "${name}" is already the namespace of ${owner}.`
    );
  }
};

// Read `resolveBranch` from the content provider's segment, and remove it from
// the routable ops of every segment, as claimAuthTransportHooks does for auth.
const claimBranchResolver = (
  segmentsByNamespace: Map<string, ResolvedServerSegment>,
  contentProvider: PluginManifest | undefined
): ServerSegment['resolveBranch'] => {
  let claimed: ServerSegment['resolveBranch'];
  for (const [namespace, segment] of segmentsByNamespace) {
    const { resolveBranch, ...routableOps } = segment.ops;
    if (segment.manifest === contentProvider && resolveBranch) {
      claimed = resolveBranch;
    }
    segmentsByNamespace.set(namespace, { ...segment, ops: routableOps });
  }
  return claimed;
};

// Read the reserved `searchIndex` provider from the search plugin's segment, and
// remove it from the routable ops of every segment, so no HTTP route reaches
// `upsert` or `replace`. A segment of a `defineSearchPlugin` plugin (the ones with
// a `search` manifest key) must hold all three members.
const claimSearchIndexProvider = (
  segmentsByNamespace: Map<string, ResolvedServerSegment>,
  searchProvider: PluginManifest | undefined
): SearchIndexProvider | undefined => {
  let claimed: SearchIndexProvider | undefined;
  for (const [namespace, segment] of segmentsByNamespace) {
    const { searchIndex, ...routableOps } = segment.ops;
    if (segment.manifest.search) {
      const provider = searchIndex as Partial<SearchIndexProvider> | undefined;
      const missing = SEARCH_INDEX_MEMBERS.filter(
        (member) => typeof provider?.[member] !== 'function'
      );
      invariant(
        missing.length === 0,
        'search-provider-shape',
        `Plugin "${segment.manifest.name}" provides \`search\` but its server module's default export has no function for ${missing.map((member) => `\`${member}\``).join(', ')}.`
      );
    }
    if (segment.manifest === searchProvider && searchIndex) {
      claimed = searchIndex as SearchIndexProvider;
    }
    segmentsByNamespace.set(namespace, { ...segment, ops: routableOps });
  }
  return claimed;
};

// The hooks live in the content provider's own `update` and `create` ops, so every
// namespace that mounts them runs them: a plugin that provides several singletons
// mounts at each. A plugin that provides content but lost it to an override keeps no
// `update`, `create`, `get` or `list`.
const wrapContentSave = (
  segmentsByNamespace: Map<string, ResolvedServerSegment>,
  contentProvider: PluginManifest | undefined,
  saveConfig: Omit<ServerSaveConfig, 'write'>
): void => {
  const savingOp = (
    op: ServerOp,
    permission: string,
    refuse?: (input: unknown) => void
  ) => {
    const save = createServerSave({
      ...saveConfig,
      write: (input) => invokeOp(op, input),
    });
    return requiringPermissions(
      [permission, ...opMeta(op).permissions],
      async (input: unknown) => {
        refuse?.(input);
        return save(input, requestContext().session);
      }
    );
  };
  const refuseDisallowedCreate = (input: unknown) => {
    const collection =
      typeof input === 'object' && input !== null && 'collection' in input
        ? input.collection
        : undefined;
    const schema = saveConfig.collections?.find(
      ({ name }) => name === collection
    );
    if (schema?.allowedActions?.canCreate === false) {
      throw new ProviderRefusalError(
        'forbidden',
        `Collection "${collection}" does not allow new documents.`
      );
    }
  };
  for (const [namespace, segment] of segmentsByNamespace) {
    if (!segment.manifest.provides.includes('content')) continue;
    const { update, create, get, list, ...otherOps } = segment.ops;
    if (segment.manifest !== contentProvider) {
      if (update || create || get || list) {
        segmentsByNamespace.set(namespace, { ...segment, ops: otherOps });
      }
      continue;
    }
    if (!update) continue;
    if (typeof update !== 'function') {
      const { update: _notAnOp, ...routableOps } = segment.ops;
      segmentsByNamespace.set(namespace, { ...segment, ops: routableOps });
      continue;
    }
    segmentsByNamespace.set(namespace, {
      ...segment,
      ops: {
        ...segment.ops,
        update: savingOp(update, CONTENT_SAVE_PERMISSION),
        ...(typeof create === 'function'
          ? {
              create: savingOp(
                create,
                CONTENT_CREATE_PERMISSION,
                refuseDisallowedCreate
              ),
            }
          : {}),
      },
    });
  }
};

// Read the transport hooks from the auth segment, and remove them from the routable
// ops of every segment that provides auth. A plugin providing several singletons
// mounts its one segment at each, so `media/getSession` would otherwise route. The
// dispatch then returns 404 for their names through its normal lookup.
// A client-only auth plugin that overrides a server one leaves no hooks.
// Without a callable getSession, this returns null, so every non-public op fails
// closed. A rolePermissions that is not callable fails the composition.
const claimAuthTransportHooks = (
  segmentsByNamespace: Map<string, ResolvedServerSegment>,
  authProvider: PluginManifest | undefined
): AuthTransportHooks | null => {
  const authSegment = segmentsByNamespace.get(AUTH_CAPABILITY);
  for (const [namespace, segment] of segmentsByNamespace) {
    if (!segment.manifest.provides.includes(AUTH_CAPABILITY)) continue;
    const { getSession, rolePermissions, ...routableOps } = segment.ops;
    segmentsByNamespace.set(namespace, { ...segment, ops: routableOps });
  }
  if (!authSegment || authSegment.manifest !== authProvider) return null;
  const { getSession, rolePermissions } = authSegment.ops;
  if (typeof getSession !== 'function') return null;
  invariant(
    rolePermissions === undefined || typeof rolePermissions === 'function',
    'auth-role-permissions-not-callable',
    'The auth provider declares `rolePermissions` but it is not a function.'
  );
  return {
    getSession: getSession as AuthTransportHooks['getSession'],
    rolePermissions: rolePermissions as AuthTransportHooks['rolePermissions'],
  };
};

interface RpcRoute {
  namespace: string;
  opName: string;
}

// Why a request is refused before it reaches an operation, or null when nothing here
// refuses it: the method and the two CSRF gates. None of them needs a composed plugin
// to answer, which is why they run before the runtime exists.
const refusalOf = (request: Request): Response | null => {
  if (request.method !== 'POST') {
    return errorResponse(405, 'method-not-allowed', 'RPC operations are POST.');
  }
  // The CSRF guard (ADR-008). A cross-origin fetch with application/json always
  // starts a CORS preflight, and this server never answers one. A forged cross-site
  // POST therefore cannot reach an operation that changes state, even when getSession
  // reads a cookie. Compare the MIME essence, and not a substring. A safelisted type
  // that holds the string as a parameter sends no preflight. One example is
  // `text/plain; charset=application/json`.
  const mimeEssence = request.headers
    .get('content-type')
    ?.replace(/;.*/, '')
    .trim()
    .toLowerCase();
  if (mimeEssence !== 'application/json') {
    return errorResponse(
      415,
      'unsupported-media-type',
      'RPC requests must be application/json.'
    );
  }
  // The second gate. The preflight above holds only while nothing answers OPTIONS, and
  // a host app that mounts a global CORS middleware voids it without touching this
  // file. A browser that sends this header states the relationship itself.
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return errorResponse(
      403,
      'cross-site-forbidden',
      'Cross-site RPC requests are refused.'
    );
  }
  return null;
};

const routeOf = (request: Request, mountPath?: string): RpcRoute | null => {
  const segments = new URL(request.url).pathname.split('/').filter(Boolean);
  const routed = mountPath
    ? segmentsBelowMount(segments, mountPath)
    : segments.slice(-2);
  const [namespace, opName] = routed ?? [];
  if (!namespace || !opName) return null;
  return { namespace, opName };
};

const segmentsBelowMount = (
  segments: string[],
  mountPath: string
): string[] | null => {
  const mount = mountPath.split('/').filter(Boolean);
  if (segments.length !== mount.length + 2) return null;
  if (mount.some((segment, index) => segments[index] !== segment)) return null;
  return segments.slice(mount.length);
};

// One catch covers all the code after the routing, because that code belongs to the
// plugins. A thrown error carries internal details, which must not reach an HTTP
// body. The runtime context covers the same region, so use() also resolves inside
// the auth hooks.
const dispatch = async (
  runtime: ServerRuntime,
  request: Request,
  { namespace, opName }: RpcRoute
): Promise<Response> => {
  try {
    return await serverRuntimeStorage.run(runtime, () =>
      authorizeAndInvokeOp(runtime, request, namespace, opName)
    );
  } catch (cause) {
    return toErrorResponse(cause, `RPC op "${namespace}/${opName}"`);
  }
};

const authorizeAndInvokeOp = async (
  runtime: ServerRuntime,
  request: Request,
  namespace: string,
  opName: string
): Promise<Response> => {
  if (namespace === SESSION_NAMESPACE && opName === SESSION_PERMISSIONS_OP) {
    return answerSessionPermissions(runtime, request);
  }
  const mounted = runtime.segmentsByNamespace.get(namespace);
  const op = mounted ? routedOp(mounted, opName) : undefined;
  if (!mounted || !op) {
    return errorResponse(
      404,
      'not-found',
      `No operation "${namespace}/${opName}".`
    );
  }

  // Secure by default (ADR-008 §1). Authenticate the caller before you invoke an
  // operation. A publicOp is the one exception. It also skips the plugin-level
  // `requires`, because a caller with no session has no permissions to check.
  const meta = opMeta(op);
  let session: Session | null = null;
  if (!meta.public) {
    const authorization = await authorizeRequest(runtime, request, [
      mounted.manifest.requires?.permission,
      ...meta.permissions,
    ]);
    if ('refusal' in authorization) return authorization.refusal;
    session = authorization.session;
  }

  let input: unknown;
  const body = await request.text();
  if (body) {
    try {
      input = JSON.parse(body);
    } catch {
      return errorResponse(400, 'invalid-json', 'Body must be JSON.');
    }
  }

  const result = await requestContextStorage.run(
    { request, session, authProvider: runtime.authProvider },
    () => invokeOp(op, input)
  );
  return Response.json(result ?? null);
};

// Needs a session and no permission. Where no auth hooks exist, the server checks
// nothing and accepts every request, so the answer is the wildcard; it grants
// nothing, because only the server's own check enforces.
const answerSessionPermissions = async (
  runtime: ServerRuntime,
  request: Request
): Promise<Response> => {
  if (!runtime.authHooks) return Response.json(['*']);
  const session = await runtime.authHooks.getSession(request);
  if (!session) return errorResponse(401, 'unauthenticated', 'No CMS session.');
  return Response.json(await permissionsOf(runtime.authHooks, session));
};

export type Authorization = { session: Session } | { refusal: Response };

const refuse = (
  status: number,
  code: string,
  message: string
): Authorization => ({ refusal: errorResponse(status, code, message) });

// The session, when it grants every permission. Otherwise the refusal to send.
const authorizeRequest = async (
  runtime: ServerRuntime,
  request: Request,
  permissions: (string | undefined)[]
): Promise<Authorization> => {
  if (!runtime.authHooks) {
    return refuse(401, 'unauthenticated', 'No CMS session.');
  }
  const session = await runtime.authHooks.getSession(request);
  if (!session) {
    return refuse(401, 'unauthenticated', 'No CMS session.');
  }
  for (const permission of permissions) {
    if (!permission) continue;
    const allowed = await hasPermission(runtime.authHooks, session, permission);
    if (!allowed) {
      return refuse(
        403,
        'forbidden',
        `Requires the "${permission}" permission.`
      );
    }
  }
  return { session };
};

// The own-property check and the function check keep the prototype members, such as
// `toString`, and any value that is not an operation, off the routes. The auth hooks
// need no rule here, because the composition already removed them from the ops.
const routedOp = (
  mounted: ResolvedServerSegment,
  opName: string
): ServerOp | undefined => {
  if (!Object.hasOwn(mounted.ops, opName)) return undefined;
  const op = mounted.ops[opName];
  return typeof op === 'function' ? op : undefined;
};

// The one place that removes the `never` input of ServerOp for the call.
// core/plugin.ts explains that choice.
const invokeOp = (op: ServerOp, input: unknown): Promise<unknown> =>
  (op as (input: unknown) => Promise<unknown>)(input);

// A provider that resolves the roles owns the whole map (ADR-008 §3 and §4).
const permissionsOfRole = async (
  authHooks: AuthTransportHooks,
  role: string
): Promise<readonly string[]> =>
  authHooks.rolePermissions
    ? await authHooks.rolePermissions(role)
    : (DEFAULT_ROLE_PERMISSIONS[role] ?? []);

const permissionsOf = async (
  authHooks: AuthTransportHooks,
  session: Session
): Promise<string[]> => {
  const granted = new Set<string>();
  for (const role of session.roles) {
    for (const permission of await permissionsOfRole(authHooks, role)) {
      granted.add(permission);
    }
  }
  return [...granted];
};

const hasPermission = async (
  authHooks: AuthTransportHooks,
  session: Session,
  permission: string
): Promise<boolean> => {
  for (const role of session.roles) {
    const permissions = await permissionsOfRole(authHooks, role);
    if (permissions.includes('*') || permissions.includes(permission)) {
      return true;
    }
  }
  return false;
};

const serverConflictError = (
  conflict: RegistryConflict,
  namespace: string
): Error =>
  new Error(
    conflict === REGISTRY_CONFLICTS.duplicateOverride
      ? `Two plugins both declare an \`overrides\` for "${namespace}" server ops.`
      : `Two plugins mount server ops at "${namespace}". Declare \`overrides\` ` +
          'on the intended replacement.'
  );

const mountSegmentsOf = (mountPath: string): string[] =>
  mountPath.split('/').filter(Boolean);

const mountPathOf = (mount: readonly string[]): string =>
  mount.map((segment) => `/${segment}`).join('');

const routeNamesOf = (plugins: PluginManifest[]): ReadonlySet<string> =>
  new Set(plugins.flatMap((plugin) => plugin.routes ?? []));

// Whole path segments only: `<mount>/mcp`, `<mount>/mcp/` and `<mount>/mcp/x`
// match `mcp`, and `<mount>/mcpx` does not. Without a pinned mount the route is the
// last segment that names a route, as an op's route is the last two segments, and
// the mount is whatever precedes it.
const routeMatchOf = (
  request: Request,
  pinnedMount: readonly string[] | undefined,
  routeNames: ReadonlySet<string>
): { name: string; mount: readonly string[] } | undefined => {
  if (routeNames.size === 0) return undefined;
  const segments = new URL(request.url).pathname.split('/').filter(Boolean);
  if (pinnedMount) {
    if (segments.length <= pinnedMount.length) return undefined;
    if (pinnedMount.some((segment, index) => segments[index] !== segment)) {
      return undefined;
    }
    const name = segments[pinnedMount.length];
    return routeNames.has(name) ? { name, mount: pinnedMount } : undefined;
  }
  const index = segments.findLastIndex((segment) => routeNames.has(segment));
  if (index < 0) return undefined;
  return { name: segments[index], mount: segments.slice(0, index) };
};

const routeNameOf = (
  request: Request,
  mount: readonly string[],
  routeNames: ReadonlySet<string>
): string | undefined => routeMatchOf(request, mount, routeNames)?.name;

const authorizationServerOf = (plugins: PluginManifest[]): string | undefined =>
  capabilityProvider(plugins, AUTH_CAPABILITY)?.auth?.authorizationServer;

interface VerifiedRouteRequest {
  session: Session | null;
  token: string | undefined;
}

interface RouteHost {
  /** The origin plus the mount path, with no trailing slash. */
  mountUrl: string;
  authorizationServer: string | undefined;
  contentProvider: string | undefined;
  auth: RouteContext['auth'];
  schema: TinaSchema | undefined;
  /** The verified session of the request, or null for a refusal. */
  as: (request: Request) => Promise<VerifiedRouteRequest | null>;
  /** Runs one op request in-process through the host's own dispatch. */
  dispatch: (opRequest: Request) => Promise<Response>;
}

// A throw from a route answers a generic 500, as a throw from an op does.
const serveRoute = async (
  name: string,
  handler: RouteHandler,
  request: Request,
  runtime: ServerRuntime,
  host: RouteHost
): Promise<Response> => {
  const context: RouteContext = {
    url: new URL(`${host.mountUrl}/${name}`),
    authorizationServer: host.authorizationServer,
    contentProvider: host.contentProvider,
    auth: host.auth,
    schema: host.schema ?? { collections: [...runtime.collections] },
    as: async (routeRequest) => {
      const verified = await host.as(routeRequest);
      if (!verified) return null;
      return {
        session: verified.session,
        // Only the bearer token crosses to the op request: no `Origin` and no
        // `sec-fetch-site` of the route request reaches the RPC refusals.
        server: createRpcClient({
          url: host.mountUrl,
          getToken: () => verified.token,
          fetch: (input, init) => host.dispatch(new Request(input, init)),
        }),
      };
    },
  };
  try {
    return await serverRuntimeStorage.run(runtime, () =>
      handler(request, context)
    );
  } catch (cause) {
    console.error(`[tinacms] Route "${name}" failed:`, cause);
    return errorResponse(500, 'op-failed', 'Operation failed.');
  }
};

/**
 * The route host of the local Data Layer (ADR-007). It composes every server
 * segment with no `onInit`, on the first route request, as the other local
 * runners do. `null` when no plugin lists a route.
 */
export const createLocalRouteServer = (
  plugins: PluginManifest[],
  mountPath: string,
  schema: TinaSchema
) => {
  const routeNames = routeNamesOf(plugins);
  if (routeNames.size === 0) return null;
  const mount = mountSegmentsOf(mountPath);
  const composedOf = lazyComposedOf(plugins);
  return {
    routeNameOf: (request: Request) => routeNameOf(request, mount, routeNames),
    serve: async (
      request: Request,
      name: string,
      host: Pick<RouteHost, 'auth' | 'as' | 'dispatch'>
    ): Promise<Response> => {
      let composed: ComposedServer;
      try {
        composed = await composedOf();
      } catch (cause) {
        console.error('[tinacms] Route server failed to compose:', cause);
        return errorResponse(
          500,
          'runtime-compose-failed',
          'Server runtime failed to compose.'
        );
      }
      const handler = composed.routes.get(name);
      if (!handler) {
        return errorResponse(404, 'not-found', `No route "${name}".`);
      }
      return serveRoute(name, handler, request, composed.runtime, {
        ...host,
        mountUrl: `${new URL(request.url).origin}${mountPathOf(mount)}`,
        authorizationServer:
          host.auth === 'open-local'
            ? undefined
            : authorizationServerOf(plugins),
        contentProvider: capabilityProvider(plugins, 'content')?.name,
        schema,
      });
    },
  };
};
