import { McpAuthType, McpToolDef, McpTransport } from '../../shared/types';

interface McpServerConfig {
  id: number;
  name: string;
  transport: McpTransport;
  endpoint_url: string;
  auth_type: McpAuthType;
  auth_config_json: string | null;
}

/**
 * Builds authentication headers for a remote MCP server from stored auth_config_json.
 */
function buildMcpHeaders(mcp: McpServerConfig): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };

  if (!mcp.auth_config_json || mcp.auth_type === 'none') {
    return headers;
  }

  try {
    const cfg = JSON.parse(mcp.auth_config_json) as Record<string, string>;
    if (mcp.auth_type === 'bearer' && cfg.token) {
      headers['Authorization'] = `Bearer ${cfg.token}`;
    } else if (mcp.auth_type === 'api_key_header' && cfg.header_name && cfg.api_key) {
      headers[cfg.header_name] = cfg.api_key;
    } else if (mcp.auth_type === 'custom_headers' && cfg.headers && typeof cfg.headers === 'object') {
      for (const [k, v] of Object.entries(cfg.headers as Record<string, string>)) {
        headers[k] = String(v);
      }
    }
  } catch {
    // ignore malformed auth json
  }
  return headers;
}

/**
 * Parses either standard JSON or single-event SSE payload returned by Streamable HTTP MCP endpoints.
 */
async function parseMcpResponse(res: Response): Promise<Record<string, unknown>> {
  const contentType = res.headers.get('content-type') || '';
  const text = await res.text();

  if (contentType.includes('text/event-stream') || text.startsWith('event:') || text.startsWith('data:')) {
    const lines = text.split(/\r?\n/);
    for (const line of lines) {
      if (line.startsWith('data:')) {
        const jsonPart = line.slice(5).trim();
        if (jsonPart && jsonPart !== '[DONE]') {
          try {
            return JSON.parse(jsonPart) as Record<string, unknown>;
          } catch {
            // continue scanning
          }
        }
      }
    }
    throw new Error('Unable to parse JSON-RPC response from remote MCP SSE stream.');
  }

  return JSON.parse(text) as Record<string, unknown>;
}

/**
 * Sends a JSON-RPC 2.0 request to a remote MCP server endpoint.
 */
async function sendMcpJsonRpc(
  mcp: McpServerConfig,
  method: string,
  params: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  const headers = buildMcpHeaders(mcp);
  const res = await fetch(mcp.endpoint_url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method,
      params,
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Remote MCP HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const rpc = await parseMcpResponse(res);
  if (rpc.error) {
    const errObj = rpc.error as { message?: string };
    throw new Error(`Remote MCP JSON-RPC error: ${errObj.message || JSON.stringify(rpc.error)}`);
  }
  return (rpc.result as Record<string, unknown>) || {};
}

/**
 * Discovers tools exposed by a remote MCP server (`initialize` + `tools/list`).
 */
export async function discoverRemoteMcpTools(mcp: McpServerConfig): Promise<McpToolDef[]> {
  try {
    await sendMcpJsonRpc(mcp, 'initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'ai-teams', version: '1.0.0' },
    }).catch(() => undefined);

    const listResult = await sendMcpJsonRpc(mcp, 'tools/list', {});
    const tools = (listResult.tools as Array<Record<string, unknown>>) || [];
    return tools.map((t) => ({
      name: String(t.name),
      description: t.description ? String(t.description) : undefined,
      inputSchema: (t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} },
    }));
  } catch (err) {
    throw new Error(`Failed discovering tools from MCP "${mcp.name}": ${(err as Error).message}`);
  }
}

/**
 * Calls a discovered tool on a remote MCP server via JSON-RPC `tools/call`.
 */
export async function invokeRemoteMcpTool(
  mcp: McpServerConfig,
  remoteToolName: string,
  args: Record<string, unknown>
): Promise<string> {
  const result = await sendMcpJsonRpc(mcp, 'tools/call', {
    name: remoteToolName,
    arguments: args,
  });
  return JSON.stringify(result, null, 2);
}
