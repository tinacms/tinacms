import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRpcHandler } from '../../rpc/handler';
import { mcpClient, mcpRequest } from '../../test/mcp-client';
import { tinaCloudIdentity } from '../../test/tinacloud-login';
import {
  TINACLOUD_AUTHORIZATION_SERVER_URL,
  TINACLOUD_IDENTITY_URL,
} from '../tinacloud/client';
import { contentUrl } from '../tinacloud/content/request';
import { tinaCloud } from '../tinacloud/tinacloud.plugin';

const IDENTITY_ORIGIN = new URL(TINACLOUD_IDENTITY_URL).origin;

const isIdentityUrl = (url: string): boolean =>
  new URL(url).origin === IDENTITY_ORIGIN;

import { mcpPlugin } from './mcp.plugin';

const MCP_URL = 'https://site.example/api/tina/mcp';
const ACCEPTED = 'mcp-token';

const handler = createRpcHandler({
  plugins: [tinaCloud({ clientId: 'abc' }), mcpPlugin()],
  schema: {
    collections: [
      {
        name: 'post',
        path: 'content/posts',
        format: 'mdx',
        fields: [
          { type: 'string', name: 'title' },
          { type: 'string', name: 'summary' },
        ],
      },
    ],
  },
});

const graphQLError = (code: string) =>
  Response.json({ errors: [{ message: code, extensions: { code } }] });

// A fake TinaCloud. Identity accepts one token. Content answers on `main`.
const stubTinaCloud = (
  options: {
    refuseWrites?: boolean;
    savedValues?: Record<string, unknown>;
    absent?: boolean;
  } = {}
): ReturnType<typeof vi.fn> => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const authorization = new Headers(init?.headers).get('authorization');
    if (isIdentityUrl(url)) {
      if (authorization !== `Bearer ${ACCEPTED}`) {
        return new Response('unauthorized', { status: 401 });
      }
      if (url === `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`) {
        return Response.json({ role: 'editor', defaultBranch: 'main' });
      }
      return tinaCloudIdentity(url, { role: 'editor' });
    }
    if (url !== contentUrl('abc', 'main')) {
      return graphQLError('BRANCH_NOT_FOUND');
    }
    const { query, variables } = JSON.parse(String(init?.body));
    if (String(query).includes('updateDocument')) {
      if (options.refuseWrites) {
        return new Response('token refused', { status: 401 });
      }
      return Response.json({
        data: {
          updateDocument: {
            _sys: { path: variables.path, revision: 'r1' },
            _values: variables.params,
          },
        },
      });
    }
    if (String(query).includes('createDocument')) {
      return Response.json({
        data: {
          createDocument: {
            _sys: { path: variables.path, revision: 'r1' },
            _values: variables.params,
          },
        },
      });
    }
    if (String(query).includes('document(')) {
      return Response.json({
        data: {
          document: options.absent
            ? null
            : {
                _sys: { path: variables.path, revision: 'r1' },
                _values: options.savedValues ?? {
                  title: 'A',
                  summary: 'old',
                },
              },
        },
      });
    }
    return Response.json({
      data: {
        collection: {
          documents: {
            edges: [
              {
                node: {
                  _sys: {
                    path: 'content/posts/a.mdx',
                    relativePath: 'a.mdx',
                    title: 'A',
                  },
                },
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

type FetchCall = [string, RequestInit | undefined];

const contentCalls = (fetchMock: ReturnType<typeof vi.fn>) =>
  (fetchMock.mock.calls as FetchCall[]).filter(
    ([url]) => new URL(url).origin === new URL(contentUrl('abc', '')).origin
  );

const writesOf = (fetchMock: ReturnType<typeof vi.fn>) =>
  contentCalls(fetchMock).filter(([, init]) =>
    /updateDocument|createDocument/.test(String(init?.body))
  );

afterEach(() => vi.unstubAllGlobals());

describe('the MCP endpoint with tinaCloud()', () => {
  it('names the TinaCloud authorization server in the metadata', async () => {
    const response = await handler(
      new Request(`${MCP_URL}/.well-known/oauth-protected-resource`)
    );
    expect(await response.json()).toMatchObject({
      authorization_servers: [TINACLOUD_AUTHORIZATION_SERVER_URL],
    });
  });

  it('runs list_documents with a token TinaCloud identity accepts, and sends that token to content', async () => {
    const fetchMock = stubTinaCloud();
    const outcome = await mcpClient(handler, MCP_URL, ACCEPTED).callTool(
      'list_documents',
      { collection: 'post' }
    );
    expect(outcome).toEqual({
      isError: false,
      value: { documents: [{ path: 'content/posts/a.mdx', title: 'A' }] },
    });
    const calls = contentCalls(fetchMock);
    expect(calls.length).toBeGreaterThan(0);
    for (const [, init] of calls) {
      expect(new Headers(init?.headers).get('authorization')).toBe(
        `Bearer ${ACCEPTED}`
      );
    }
  });

  it('answers 401 invalid_token for a token TinaCloud identity refuses', async () => {
    const fetchMock = stubTinaCloud();
    const response = await handler(
      mcpRequest(MCP_URL, { method: 'tools/list' }, { token: 'other-site' })
    );
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toContain(
      'error="invalid_token"'
    );
    expect(contentCalls(fetchMock)).toEqual([]);
  });

  it('reads with get_document and writes with update_document, with the editor token', async () => {
    const fetchMock = stubTinaCloud();
    const client = mcpClient(handler, MCP_URL, ACCEPTED);
    expect(
      await client.callTool('get_document', {
        collection: 'post',
        path: 'content/posts/a.mdx',
      })
    ).toEqual({
      isError: false,
      value: {
        path: 'content/posts/a.mdx',
        value: { title: 'A', summary: 'old' },
      },
    });
    expect(
      await client.callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.mdx',
        values: { summary: 'new' },
      })
    ).toEqual({
      isError: false,
      value: { path: 'content/posts/a.mdx', hookWarnings: [] },
    });
    const [write] = writesOf(fetchMock);
    expect(JSON.parse(String(write?.[1]?.body)).variables).toEqual({
      collection: 'post',
      path: 'content/posts/a.mdx',
      params: { title: 'A', summary: 'new' },
      baseRef: 'r1',
    });
    expect(new Headers(write?.[1]?.headers).get('authorization')).toBe(
      `Bearer ${ACCEPTED}`
    );
  });

  it('answers branch-not-found for a branch TinaCloud does not know', async () => {
    stubTinaCloud();
    const outcome = await mcpClient(handler, MCP_URL, ACCEPTED).callTool(
      'get_document',
      { collection: 'post', path: 'content/posts/a.mdx', branch: 'nope' }
    );
    expect(outcome).toMatchObject({
      isError: true,
      value: { code: 'branch-not-found' },
    });
  });

  it('answers unauthorized when TinaCloud refuses the token mid-call', async () => {
    const fetchMock = stubTinaCloud({ refuseWrites: true });
    const outcome = await mcpClient(handler, MCP_URL, ACCEPTED).callTool(
      'update_document',
      {
        collection: 'post',
        path: 'content/posts/a.mdx',
        values: { summary: 'new' },
      }
    );
    expect(outcome).toMatchObject({
      isError: true,
      value: { code: 'unauthorized' },
    });
    expect(writesOf(fetchMock)).toHaveLength(1);
  });

  it('creates a document with the editor token', async () => {
    const fetchMock = stubTinaCloud({ absent: true });
    const outcome = await mcpClient(handler, MCP_URL, ACCEPTED).callTool(
      'create_document',
      {
        collection: 'post',
        path: 'content/posts/new.mdx',
        value: { title: 'N' },
      }
    );
    expect(outcome).toEqual({
      isError: false,
      value: { path: 'content/posts/new.mdx', hookWarnings: [] },
    });
    const [write] = writesOf(fetchMock);
    expect(JSON.parse(String(write?.[1]?.body))).toMatchObject({
      query: expect.stringContaining('createDocument'),
      variables: { path: 'content/posts/new.mdx', params: { title: 'N' } },
    });
    expect(new Headers(write?.[1]?.headers).get('authorization')).toBe(
      `Bearer ${ACCEPTED}`
    );
  });

  it('refuses to create over an existing document and writes nothing', async () => {
    const fetchMock = stubTinaCloud();
    const outcome = await mcpClient(handler, MCP_URL, ACCEPTED).callTool(
      'create_document',
      {
        collection: 'post',
        path: 'content/posts/a.mdx',
        value: { title: 'N' },
      }
    );
    expect(outcome).toMatchObject({
      isError: true,
      value: { code: 'name-taken' },
    });
    expect(writesOf(fetchMock)).toEqual([]);
  });
});

describe('update_document on TinaCloud', () => {
  it('queues a call with no branch and a call on the default branch as one document', async () => {
    let saved: Record<string, unknown> = { title: 'Old', summary: 'old' };
    const order: string[] = [];
    let releaseFirstRead: () => void = () => {};
    const firstRead = new Promise<void>((resolve) => {
      releaseFirstRead = resolve;
    });
    let reads = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (isIdentityUrl(url)) {
          if (url === `${TINACLOUD_IDENTITY_URL}/v2/apps/abc`) {
            return Response.json({ role: 'editor', defaultBranch: 'main' });
          }
          return tinaCloudIdentity(url, { role: 'editor' });
        }
        const { query, variables } = JSON.parse(String(init?.body));
        if (String(query).includes('updateDocument')) {
          order.push('write');
          saved = variables.params;
          return Response.json({
            data: {
              updateDocument: {
                _sys: { path: variables.path, revision: 'r1' },
                _values: saved,
              },
            },
          });
        }
        order.push('read');
        reads += 1;
        if (reads === 1) await firstRead;
        return Response.json({
          data: {
            document: {
              _sys: { path: variables.path, revision: 'r1' },
              _values: saved,
            },
          },
        });
      })
    );
    const client = mcpClient(handler, MCP_URL, ACCEPTED);
    const first = client.callTool('update_document', {
      collection: 'post',
      path: 'content/posts/a.mdx',
      values: { title: 'A' },
    });
    await vi.waitFor(() => expect(order).toEqual(['read']));
    const second = client.callTool('update_document', {
      collection: 'post',
      path: 'content/posts/a.mdx',
      values: { summary: 'B' },
      branch: 'main',
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(order).toEqual(['read']);
    releaseFirstRead();
    expect((await first).isError).toBe(false);
    expect((await second).isError).toBe(false);
    expect(order).toEqual(['read', 'write', 'read', 'write']);
    expect(saved).toEqual({ title: 'A', summary: 'B' });
  });

  it('sends back only the collection fields of a saved value', async () => {
    const fetchMock = stubTinaCloud({
      savedValues: {
        __typename: 'Post',
        _sys: { filename: 'a' },
        title: 'A',
        summary: 'old',
      },
    });
    const outcome = await mcpClient(handler, MCP_URL, ACCEPTED).callTool(
      'update_document',
      {
        collection: 'post',
        path: 'content/posts/a.mdx',
        values: { summary: 'new' },
      }
    );
    expect(outcome.isError).toBe(false);
    expect(
      writesOf(fetchMock).map(
        ([, init]) => JSON.parse(String(init?.body)).variables.params
      )
    ).toEqual([{ title: 'A', summary: 'new' }]);
  });
});
