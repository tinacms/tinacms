import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { bearerTokenOf } from '../../core/auth/bearer';
import { MAX_REQUEST_BODY_BYTES } from '../../core/request-body';
import type { RouteContext } from '../../core/route/contract';
import type { McpContentOps } from './content-ops';
import { registerContentTools } from './tools';

const WELL_KNOWN_PATH = '/.well-known/oauth-protected-resource';

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

const mcpError = (
  status: number,
  code: string,
  message: string,
  headers?: HeadersInit
): Response => Response.json({ error: { code, message } }, { status, headers });

const metadataUrlOf = (route: RouteContext): string =>
  `${route.url.href}${WELL_KNOWN_PATH}`;

const unauthenticated = (route: RouteContext, invalidToken: boolean) =>
  mcpError(401, 'unauthenticated', 'Sign in to use the MCP endpoint.', {
    'www-authenticate': `Bearer resource_metadata="${metadataUrlOf(route)}"${invalidToken ? ', error="invalid_token"' : ''}`,
    'cache-control': 'no-store',
  });

const setupRefusalOf = (route: RouteContext): Response | null => {
  if (route.auth === 'none') {
    return mcpError(
      503,
      'mcp-needs-auth',
      'The MCP endpoint needs an auth plugin. Add an auth plugin to the plugins in tina/config.ts.'
    );
  }
  if (route.auth === 'session' && !route.authorizationServer) {
    return mcpError(
      503,
      'mcp-auth-unsupported',
      "This auth provider doesn't support MCP sign-in yet."
    );
  }
  if (
    route.auth === 'session' &&
    route.url.protocol === 'http:' &&
    !LOOPBACK_HOSTNAMES.has(route.url.hostname)
  ) {
    return mcpError(
      500,
      'mcp-needs-https',
      `The server sees the MCP URL as ${route.url.href}, but MCP sign-in needs https. Pass the public https origin of the site to mcpPlugin({ publicUrl }), or make the proxy pass the https scheme to the adapter.`
    );
  }
  return null;
};

class BodyTooLargeError extends Error {}

const readBodyWithin = async (
  request: Request,
  limit: number
): Promise<string> => {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > limit) {
      await reader.cancel();
      throw new BodyTooLargeError();
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(bytes);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(joined);
};

const parsedJsonOf = (body: string): { parsedBody: unknown } | undefined => {
  try {
    return { parsedBody: JSON.parse(body) };
  } catch {
    return undefined;
  }
};

const serveMetadata = (route: RouteContext, request: Request): Response => {
  if (route.auth === 'open-local' || !route.authorizationServer) {
    return mcpError(404, 'not-found', 'This endpoint needs no sign-in.');
  }
  if (request.method !== 'GET') {
    return mcpError(405, 'method-not-allowed', 'Use GET.', { allow: 'GET' });
  }
  return Response.json(
    {
      resource: route.url.href,
      authorization_servers: [route.authorizationServer],
      bearer_methods_supported: ['header'],
    },
    { headers: { 'cache-control': 'no-store' } }
  );
};

/** The `mcp` route (ADR-007): Protected Resource Metadata, the 401, and stateless MCP. */
export const handleMcpRequest = async (
  request: Request,
  hostRoute: RouteContext,
  publicOrigin?: string
): Promise<Response> => {
  const route = publicOrigin
    ? { ...hostRoute, url: new URL(hostRoute.url.pathname, publicOrigin) }
    : hostRoute;
  const setupRefusal = setupRefusalOf(route);
  if (setupRefusal) return setupRefusal;

  const origin = request.headers.get('origin');
  if (origin !== null && origin !== route.url.origin) {
    return mcpError(
      403,
      'cross-origin-forbidden',
      'The Origin of this request is not the origin of the MCP endpoint.'
    );
  }

  const subPath = new URL(request.url).pathname
    .slice(route.url.pathname.length)
    .replace(/\/$/, '');
  if (subPath === WELL_KNOWN_PATH) return serveMetadata(route, request);
  if (subPath !== '') {
    return mcpError(404, 'not-found', 'No MCP resource at this path.');
  }
  // Stateless MCP over POST only. The SDK would answer GET with an SSE stream
  // and DELETE with 200.
  if (request.method !== 'POST') {
    return mcpError(405, 'method-not-allowed', 'MCP requests are POST.', {
      allow: 'POST',
    });
  }

  const needsSession = route.auth === 'session';
  if (needsSession && !bearerTokenOf(request)) {
    return unauthenticated(route, false);
  }

  let body: string;
  try {
    body = await readBodyWithin(request, MAX_REQUEST_BODY_BYTES);
  } catch (cause) {
    if (cause instanceof BodyTooLargeError) {
      return mcpError(
        413,
        'body-too-large',
        `The request body is larger than ${MAX_REQUEST_BODY_BYTES} bytes.`
      );
    }
    throw cause;
  }

  const caller = await route.as<McpContentOps>(request);
  if (!caller) return unauthenticated(route, true);

  // The SDK refuses to connect one server to a second transport, and the tools
  // bind to this request's caller, so each request gets its own pair.
  const server = new McpServer({ name: 'tinacms', version: '1.0.0' });
  registerContentTools(server, caller, route);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    // The parsed body skips the SDK's own size cap: this route already holds
    // the body to MAX_REQUEST_BODY_BYTES.
    return await transport.handleRequest(
      new Request(request.url, {
        method: 'POST',
        headers: request.headers,
        body,
      }),
      parsedJsonOf(body)
    );
  } finally {
    await server.close();
  }
};
