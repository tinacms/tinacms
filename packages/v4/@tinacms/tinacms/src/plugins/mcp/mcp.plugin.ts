import { type PluginManifest, definePlugin } from '../../core/plugin';

export const MCP_PLUGIN_NAME = 'tina-mcp';

export const MCP_ROUTE = 'mcp';

/**
 * Serves MCP at `<rpcUrl>/mcp` (`/api/tina/mcp` by default). The plugin has no
 * client segment, and only its lazy server segment loads the MCP SDK.
 */
export const mcpPlugin = (): PluginManifest =>
  definePlugin({
    name: MCP_PLUGIN_NAME,
    dependsOn: ['content'],
    routes: [MCP_ROUTE],
    server: () => import('./mcp.server'),
  });
