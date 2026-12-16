import { describe, expect, it, vi } from 'vitest';
import { definePlugin } from '../../core/plugin';
import { createRpcHandler } from '../../rpc/handler';
import { defineServerPlugin, toUserId } from '../../server';
import { mcpClient } from '../../test/mcp-client';
import coreValidatorsPlugin from '../validators/core-validators.plugin';

const MCP_URL = 'https://site.example/api/tina/mcp';

// Under `vite dev` the Vite plugin and the MCP server segment load in two
// module graphs, so each has its own copy of every class.
const mcpPluginFromAnotherGraph = async () => {
  vi.resetModules();
  const { mcpPlugin } = await import('./mcp.plugin');
  return mcpPlugin();
};

describe('the MCP tools when the server segment loads in another module graph', () => {
  it('keeps each op error code and its field errors', async () => {
    const handler = createRpcHandler({
      plugins: [
        definePlugin({
          name: 'test-auth',
          provides: ['auth'],
          auth: { authorizationServer: 'https://auth.example.com' },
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
            default: defineServerPlugin({
              get: async ({ path }: { path: string }) => ({
                path,
                document: { title: 'A' },
              }),
              update: async () => ({ path: 'x', document: {} }),
            }),
          }),
        }),
        coreValidatorsPlugin,
        await mcpPluginFromAnotherGraph(),
      ],
      schema: {
        collections: [
          {
            name: 'post',
            path: 'content/posts',
            format: 'md',
            fields: [
              {
                type: 'string',
                name: 'title',
                validators: [{ name: 'required' }],
              },
            ],
          },
        ],
      },
    });
    const client = mcpClient(handler, MCP_URL, 'editor-token');
    expect(
      await client.callTool('update_document', {
        collection: 'post',
        path: 'content/posts/a.md',
        values: { title: null },
      })
    ).toMatchObject({
      isError: true,
      value: {
        code: 'validation',
        fieldErrors: { title: [expect.any(String)] },
      },
    });
    expect(
      await client.callTool('create_document', {
        collection: 'post',
        path: 'content/posts/b.md',
        value: { title: 'B' },
      })
    ).toMatchObject({ isError: true, value: { code: 'unsupported' } });
  });
});
