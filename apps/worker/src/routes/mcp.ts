import { Hono, type Context } from "hono";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { BITIG_SERVER_INSTRUCTIONS, registerBitigTools, resolveMcpActor, type McpExtraLike } from "@bitig/mcp-tools";
import { registerOrgRoleTools } from "../mcp-org-role-tools";
import { registerProjectMemoryTools } from "../mcp-project-memory-tools";
import { authorizeMcpToolRequest } from "../mcp-tool-authorization";
import type { AppEnv } from "../index";
import { createTaskWithRole } from "../role-routing/service";
import type { McpRequest } from "./mcp/context";
import { handoffHooks } from "./mcp/handoff-hooks";
import { hierarchyHooks, projectHooks, taskEventHooks } from "./mcp/project-hooks";
import { launchHooks, reportHooks } from "./mcp/run-hooks";
import { runProfileHooks } from "./mcp/run-profile-hooks";
import { workQueueHooks } from "./mcp/work-queue-hooks";
import { buildServiceDeps } from "./t3";

const MCP_SERVER_NAME = "bitig";
const MCP_SERVER_VERSION = "1.0.0";

function requestExtra(raw: Request): McpExtraLike {
  return {
    requestInfo: {
      headers: Object.fromEntries(raw.headers.entries()),
      url: new URL(raw.url),
    },
  };
}

function createServer(c: Context<AppEnv>): McpServer {
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { instructions: BITIG_SERVER_INSTRUCTIONS },
  );
  const tokenLabel = c.get("mcpTokenLabel");
  const extra = requestExtra(c.req.raw);
  const request: McpRequest = {
    c,
    t3Deps: buildServiceDeps(c),
    actor: () => resolveMcpActor(server, extra, tokenLabel),
  };
  registerBitigTools(server, c.get("storage"), {
    createTask: (input, opts) => createTaskWithRole(request.t3Deps, input, opts),
    ...reportHooks(request),
    ...handoffHooks(request),
    ...launchHooks(request),
    ...workQueueHooks(request),
    ...projectHooks(request),
    ...taskEventHooks(request),
    ...hierarchyHooks(request),
    ...(c.get("customStorageFactory") ? {} : runProfileHooks(request)),
    fallbackActor: tokenLabel,
  });
  registerOrgRoleTools(server, c);
  registerProjectMemoryTools(server, c);
  return server;
}

export const mcpRouter = new Hono<AppEnv>().all("*", async (c) => {
  const rejected = await authorizeMcpToolRequest(c);
  if (rejected) return rejected;
  const server = createServer(c);

  // Stateless mode: session management is disabled when sessionIdGenerator is omitted
  const transport = new WebStandardStreamableHTTPServerTransport();

  await server.connect(transport);

  return transport.handleRequest(c.req.raw);
});
