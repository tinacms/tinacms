import type { ServerSegment } from '../../core/plugin';
import { publicRoute } from '../../server/op-meta';
import { MCP_ROUTE } from './mcp.plugin';
import { handleMcpRequest } from './mcp-route';

// Imports no node module, and not `server/index.ts`, which loads
// `node:async_hooks`: the admin build can reach this module (ADR-007).
export default {
  routes: { [MCP_ROUTE]: publicRoute(handleMcpRequest) },
} satisfies ServerSegment;
