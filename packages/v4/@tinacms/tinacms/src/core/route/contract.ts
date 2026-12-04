import type { TinaSchema } from '../../config';
import type { RpcProxy } from '../../rpc/proxy';
import type { Session } from '../auth/contract';

/**
 * How a route host checks a session (ADR-007, Server segment routes).
 * `session`: the host has auth transport hooks, so `as()` verifies a session.
 * `open-local`: the Local Data Layer with no auth plugin. `as()` checks nothing.
 * `none`: the RPC handler with no auth transport hooks.
 */
export type RouteAuth = 'session' | 'open-local' | 'none';

export interface RouteCaller<TSegments> {
  /** Null only in `open-local`. */
  session: Session | null;
  /** Calls ops in-process through the host's own op dispatch. */
  server: RpcProxy<TSegments>;
}

export interface RouteContext {
  /** The public mount URL of the route, built from the request. */
  url: URL;
  /** The name of the plugin that provides `content`. */
  contentProvider: string | undefined;
  /** The auth provider's `auth.authorizationServer`. Undefined in `open-local`. */
  authorizationServer: string | undefined;
  auth: RouteAuth;
  /**
   * Null when the request carries no bearer token or no valid session. Never
   * null in `open-local`.
   */
  as<TSegments>(request: Request): Promise<RouteCaller<TSegments> | null>;
  schema: TinaSchema;
}

export type RouteHandler = (
  request: Request,
  route: RouteContext
) => Promise<Response>;

// Not a capability: `session` is the namespace of the core session op.
export const RESERVED_ROUTE_NAMES: readonly string[] = ['session'];
