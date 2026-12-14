import { invariant } from '../../core/invariant';
import { type PluginManifest, definePlugin } from '../../core/plugin';
import { MCP_PLUGIN_NAME, MCP_ROUTE } from './name';

export interface McpPluginOptions {
  /**
   * The origin the public reaches the site at, such as `https://site.example`.
   * Set it behind a proxy that ends TLS, where the server sees another origin.
   */
  publicUrl?: string;
}

const publicOriginOf = (publicUrl: string | undefined): string | undefined => {
  if (publicUrl === undefined) return undefined;
  const url = URL.canParse(publicUrl) ? new URL(publicUrl) : undefined;
  invariant(
    url !== undefined &&
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.href === `${url.origin}/`,
    'mcp-public-url-invalid',
    `mcpPlugin({ publicUrl }) takes an origin such as "https://site.example", with no path, query or fragment. Got "${publicUrl}".`
  );
  return url.origin;
};

/**
 * Serves MCP at `<rpcUrl>/mcp` (`/api/tina/mcp` by default). The plugin has no
 * client segment, and only its lazy server segment loads the MCP SDK.
 */
export const mcpPlugin = (options: McpPluginOptions = {}): PluginManifest => {
  const publicOrigin = publicOriginOf(options.publicUrl);
  return definePlugin({
    name: MCP_PLUGIN_NAME,
    dependsOn: ['content'],
    routes: [MCP_ROUTE],
    server: async () => {
      const { createMcpServerSegment } = await import('./mcp.server');
      return { default: createMcpServerSegment(publicOrigin) };
    },
  });
};
