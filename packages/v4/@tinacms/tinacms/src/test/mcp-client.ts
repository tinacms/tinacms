import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';

export interface McpToolOutcome {
  isError: boolean;
  value: unknown;
}

/** A JSON-RPC MCP request, as a stateless MCP client sends it. */
export const mcpRequest = (
  url: string,
  message: Record<string, unknown>,
  init: { token?: string; headers?: Record<string, string> } = {}
): Request =>
  new Request(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': LATEST_PROTOCOL_VERSION,
      ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
      ...init.headers,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, ...message }),
  });

/** Sends MCP requests to `send` and reads the tool results. */
export const mcpClient = (
  send: (request: Request) => Promise<Response>,
  url: string,
  token?: string
) => {
  const rpc = async (message: Record<string, unknown>) => {
    const response = await send(mcpRequest(url, message, { token }));
    if (response.status !== 200) {
      throw new Error(
        `MCP request answered ${response.status}: ${await response.text()}`
      );
    }
    return (await response.json()) as {
      result?: Record<string, unknown>;
      error?: unknown;
    };
  };
  return {
    listTools: async (): Promise<string[]> => {
      const { result } = await rpc({ method: 'tools/list' });
      return ((result?.tools ?? []) as { name: string }[]).map(
        ({ name }) => name
      );
    },
    callTool: async (
      name: string,
      args: Record<string, unknown> = {}
    ): Promise<McpToolOutcome> => {
      const { result } = await rpc({
        method: 'tools/call',
        params: { name, arguments: args },
      });
      const [content] = (result?.content ?? []) as { text: string }[];
      let value: unknown = content?.text;
      try {
        value = JSON.parse(content?.text ?? '');
      } catch {
        // The SDK answers an input schema failure in plain text.
      }
      return { isError: result?.isError === true, value };
    },
  };
};
