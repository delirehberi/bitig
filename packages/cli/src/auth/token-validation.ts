export interface TokenValidationResult {
  readonly ok: boolean;
  readonly serverName?: string | undefined;
  readonly serverVersion?: string | undefined;
  readonly error?: string | undefined;
}

function initializeRequest(token: string): RequestInit {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "@bitig/cli", version: "0.1.0" },
      },
    }),
  };
}

function httpFailure(response: Response): string | undefined {
  if (response.status === 401 || response.status === 403) {
    return `Authentication failed (HTTP ${String(response.status)}). Verify your Bitig MCP token.`;
  }
  if (response.ok) return undefined;
  return `MCP endpoint returned HTTP ${String(response.status)} ${response.statusText}.`;
}

function serverInfoOf(payload: unknown): { name?: unknown; version?: unknown } | undefined {
  if (payload === null || typeof payload !== "object" || !("result" in payload)) return undefined;
  const { result } = payload;
  if (typeof result !== "object" || result === null || !("serverInfo" in result)) return undefined;
  return result.serverInfo ?? {};
}

function successResult(payload: unknown): TokenValidationResult {
  const info = serverInfoOf(payload);
  if (!info) return { ok: true };
  return {
    ok: true,
    serverName: typeof info.name === "string" ? info.name : undefined,
    serverVersion: typeof info.version === "string" ? info.version : undefined,
  };
}

export async function validateMcpToken(
  mcpUrl: string,
  token: string,
  fetchFn: typeof fetch = fetch,
): Promise<TokenValidationResult> {
  const trimmedToken = token.trim();
  if (trimmedToken.length === 0) {
    return { ok: false, error: "API token must not be empty." };
  }

  try {
    const response = await fetchFn(mcpUrl, initializeRequest(trimmedToken));
    const failure = httpFailure(response);
    if (failure !== undefined) return { ok: false, error: failure };
    const contentType = response.headers.get("content-type") ?? "";
    return successResult(parseJsonRpcOrSsePayload(await response.text(), contentType));
  } catch (err) {
    return {
      ok: false,
      error: `Failed to reach Bitig MCP endpoint (${mcpUrl}): ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** The first SSE `data:` line that holds JSON. */
function parseSseData(body: string): { value: unknown } | undefined {
  for (const line of body.split(/\r?\n/)) {
    const data = line.startsWith("data:") ? line.slice("data:".length).trim() : "";
    if (data.length === 0) continue;
    try {
      return { value: JSON.parse(data) as unknown };
    } catch {
      // continue scanning SSE data lines
    }
  }
  return undefined;
}

function parseJsonRpcOrSsePayload(body: string, contentType: string): unknown {
  const event = contentType.includes("text/event-stream") ? parseSseData(body) : undefined;
  if (event) return event.value;
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return null;
  }
}
