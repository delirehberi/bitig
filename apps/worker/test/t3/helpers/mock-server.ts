import { T3_ORIGIN } from "./constants";
import type { MockT3ServerState } from "./mock-state";
import { buildToolPayload } from "./mock-tool-payload";

interface MockMcpBody {
  id?: string | number;
  method?: string;
  params?: { name?: string; arguments?: Record<string, unknown> };
}

const MCP_HEADERS = { "mcp-session-id": "mock-t3-session" };

function handleOAuthRoute(
  state: MockT3ServerState,
  origin: string,
  pathname: string,
  method: string,
): Response | undefined {
  const mcpUrl = `${origin}/mcp`;
  const expectedToken = state.accessToken ?? "t3-secret-bearer-token-value";
  const clientId = state.clientId ?? "t3-client-test-1";

  if (pathname === "/.well-known/oauth-protected-resource") {
    return Response.json({
      resource: mcpUrl,
      authorization_servers: [origin],
      scopes_supported: state.resourceScopes ?? ["mcp:tools"],
    });
  }
  if (pathname === "/.well-known/oauth-authorization-server") {
    return Response.json({
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/mcp/authorize`,
      token_endpoint: `${origin}/oauth/mcp/token`,
      registration_endpoint: `${origin}/oauth/mcp/register`,
      code_challenge_methods_supported: ["S256"],
    });
  }
  if (pathname === "/oauth/mcp/register" && method === "POST") {
    return Response.json({ client_id: clientId, client_name: "Bitig" }, { status: 201 });
  }
  if (pathname === "/oauth/mcp/token" && method === "POST") {
    return Response.json({
      access_token: expectedToken,
      token_type: "Bearer",
      expires_in: state.expiresInSeconds,
      scope: "mcp:tools",
    });
  }
  return undefined;
}

function handleMcpToolCall(state: MockT3ServerState, origin: string, body: MockMcpBody): Response {
  const toolName = body.params?.name ?? "";
  const toolArgs = body.params?.arguments ?? {};
  state.toolCalls.push({ name: toolName, arguments: toolArgs });
  const toolError = state.toolErrors?.[toolName];
  if (toolError) {
    return Response.json(
      { jsonrpc: "2.0", id: body.id, result: { isError: true, content: [{ type: "text", text: toolError }] } },
      { headers: MCP_HEADERS },
    );
  }
  const built = buildToolPayload(state, origin, toolName, toolArgs);
  if ("error" in built) {
    return Response.json(
      { jsonrpc: "2.0", id: body.id, result: { isError: true, content: [{ type: "text", text: built.error }] } },
      { headers: MCP_HEADERS },
    );
  }
  return Response.json(
    {
      jsonrpc: "2.0",
      id: body.id,
      result: {
        structuredContent: built.payload,
        content: [{ type: "text", text: JSON.stringify(built.payload) }],
      },
    },
    { headers: MCP_HEADERS },
  );
}

function handleMcpPostBody(state: MockT3ServerState, origin: string, body: MockMcpBody): Response {
  if (body.method === "initialize") {
    return Response.json(
      {
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "t3-code-mock", version: "0.1.6" },
        },
      },
      { headers: MCP_HEADERS },
    );
  }
  if (body.method === "notifications/initialized") {
    return new Response(null, { status: 202, headers: MCP_HEADERS });
  }
  if (body.method === "tools/call") {
    return handleMcpToolCall(state, origin, body);
  }
  return Response.json({ jsonrpc: "2.0", id: body.id, result: {} }, { headers: MCP_HEADERS });
}

function handleMcpRoute(state: MockT3ServerState, origin: string, req: Request): Promise<Response> {
  if (state.failMcpConnection) {
    return Promise.reject(new Error("Simulated T3 host unreachable"));
  }
  const expectedToken = state.accessToken ?? "t3-secret-bearer-token-value";
  if (req.headers.get("authorization") !== `Bearer ${expectedToken}`) {
    return Promise.resolve(Response.json({ error: "unauthorized" }, { status: 401 }));
  }
  if (req.method === "GET") return Promise.resolve(new Response(null, { status: 405 }));
  if (req.method === "DELETE") return Promise.resolve(new Response(null, { status: 204 }));
  if (req.method === "POST") {
    return req.json().then((rawBody: unknown) => handleMcpPostBody(state, origin, rawBody as MockMcpBody));
  }
  return Promise.resolve(new Response("Not Found", { status: 404 }));
}

export function createMockT3Fetch(state: MockT3ServerState): typeof fetch {
  return (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    const origin = state.origin ?? T3_ORIGIN;

    const oauthResponse = handleOAuthRoute(state, origin, url.pathname, req.method);
    if (oauthResponse) return Promise.resolve(oauthResponse);
    if (url.pathname === "/mcp") return handleMcpRoute(state, origin, req);
    return Promise.resolve(new Response("Not Found", { status: 404 }));
  };
}

