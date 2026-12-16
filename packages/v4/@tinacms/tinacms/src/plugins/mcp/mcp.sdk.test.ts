import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import {
  type OAuthClientProvider,
  UnauthorizedError,
} from '@modelcontextprotocol/sdk/client/auth.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { describe, expect, it } from 'vitest';
import { definePlugin } from '../../core/plugin';
import { createRpcHandler } from '../../rpc/handler';
import { defineServerPlugin, toUserId } from '../../server';
import { mcpPlugin } from './mcp.plugin';

const AUTHORIZATION_SERVER = 'https://auth.example.com';
const MCP_URL = 'https://site.example/api/tina/mcp';

const handler = createRpcHandler({
  plugins: [
    definePlugin({
      name: 'test-auth',
      provides: ['auth'],
      auth: { authorizationServer: AUTHORIZATION_SERVER },
      server: async () => ({
        default: defineServerPlugin({
          getSession: async (request: Request) =>
            request.headers.get('authorization') === 'Bearer editor-token'
              ? { identity: { id: toUserId('eli') }, roles: ['editor'] }
              : null,
        }),
      }),
    }),
    definePlugin({
      name: 'test-content',
      provides: ['content'],
      server: async () => ({
        default: defineServerPlugin({ get: async () => null }),
      }),
    }),
    mcpPlugin(),
  ],
  schema: { collections: [] },
});

const authorizationServerMetadata = {
  issuer: AUTHORIZATION_SERVER,
  authorization_endpoint: `${AUTHORIZATION_SERVER}/oauth2/authorize`,
  token_endpoint: `${AUTHORIZATION_SERVER}/oauth2/token`,
  registration_endpoint: `${AUTHORIZATION_SERVER}/oauth2/register`,
  response_types_supported: ['code'],
  code_challenge_methods_supported: ['S256'],
};

// The site goes to the handler. The fake authorization server answers its
// metadata and a client registration.
const siteAndAuthServer =
  (requested: string[]) =>
  async (
    input: string | URL | Request,
    init?: RequestInit
  ): Promise<Response> => {
    const request = new Request(input, init);
    requested.push(`${request.method} ${request.url}`);
    const { origin, pathname } = new URL(request.url);
    const mcp = new URL(MCP_URL);
    if (origin === mcp.origin && pathname.startsWith(mcp.pathname)) {
      return handler(request);
    }
    if (
      origin === new URL(AUTHORIZATION_SERVER).origin &&
      pathname.startsWith('/.well-known/oauth-authorization-server')
    ) {
      return Response.json(authorizationServerMetadata);
    }
    if (request.url === authorizationServerMetadata.registration_endpoint) {
      return Response.json({
        client_id: 'registered-client',
        redirect_uris: ['http://localhost:7777/callback'],
      });
    }
    return new Response('not found', { status: 404 });
  };

const clientProvider = (): OAuthClientProvider & {
  authorizationUrl?: URL;
} => {
  let verifier = '';
  let client: Awaited<ReturnType<OAuthClientProvider['clientInformation']>>;
  const provider: OAuthClientProvider & { authorizationUrl?: URL } = {
    redirectUrl: 'http://localhost:7777/callback',
    clientMetadata: {
      redirect_uris: ['http://localhost:7777/callback'],
      client_name: 'test client',
    },
    clientInformation: () => client,
    saveClientInformation: (information) => {
      client = information;
    },
    tokens: () => undefined,
    saveTokens: () => {},
    redirectToAuthorization: (url) => {
      provider.authorizationUrl = url;
    },
    saveCodeVerifier: (value) => {
      verifier = value;
    },
    codeVerifier: () => verifier,
  };
  return provider;
};

describe('the MCP endpoint with the SDK client', () => {
  it('discovers the authorization server from the 401 and asks for a token for the MCP URL', async () => {
    const requested: string[] = [];
    const provider = clientProvider();
    const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
      authProvider: provider,
      fetch: siteAndAuthServer(requested),
    });
    const client = new Client({ name: 'test', version: '1.0.0' });
    await expect(client.connect(transport)).rejects.toBeInstanceOf(
      UnauthorizedError
    );
    expect(requested).toContain(
      `GET ${MCP_URL}/.well-known/oauth-protected-resource`
    );
    const wellKnownOrigins = requested
      .map((line) => new URL(line.slice(line.indexOf(' ') + 1)))
      .filter(({ pathname }) => pathname.startsWith('/.well-known/'))
      .map(({ origin }) => origin);
    expect(wellKnownOrigins).toContain(new URL(AUTHORIZATION_SERVER).origin);
    expect(wellKnownOrigins).not.toContain(new URL(MCP_URL).origin);
    const authorizationUrl = provider.authorizationUrl;
    expect(authorizationUrl?.origin).toBe(AUTHORIZATION_SERVER);
    expect(authorizationUrl?.searchParams.get('resource')).toBe(MCP_URL);
  });

  it('lists five tools with a token the auth plugin accepts', async () => {
    const transport = new StreamableHTTPClientTransport(new URL(MCP_URL), {
      fetch: siteAndAuthServer([]),
      requestInit: { headers: { authorization: 'Bearer editor-token' } },
    });
    const client = new Client({ name: 'test', version: '1.0.0' });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).sort()).toEqual([
      'create_document',
      'get_document',
      'list_collections',
      'list_documents',
      'update_document',
    ]);
    await client.close();
  });
});
