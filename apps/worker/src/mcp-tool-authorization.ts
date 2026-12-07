import type { Context } from "hono";
import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { formatErrorResult } from "@bitig/mcp-tools";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { isActiveAgentRunState, type AgentRun } from "@bitig/core";
import type { AppEnv } from "./index";
import { loadMcpAgentRun } from "./mcp-run-token";
import { loadRunRole } from "./org-roles";

const HTTP_FORBIDDEN = 403;
const HTTP_OK = 200;
/**
 * Granted alongside every active role's allowlist: project memory (#BIT-228, #BIT-233, #BIT-240), and
 * asking a person for approval, which only ever pauses a run (#BIT-238).
 */
const ALWAYS_ALLOWED_RUN_TOOLS: ReadonlySet<string> = new Set([
  "memory_search",
  "memory_get",
  "memory_verify",
  "request_approval",
]);

async function rejectCall(context: Context<AppEnv>, run: AgentRun, message: string): Promise<never> {
  const orgId = context.get("orgId");
  if (!orgId) throw new Error("Cannot audit an MCP rejection without an authenticated organisation");
  const storage = new D1Storage({ db: context.env.DB, orgId });
  await storage.addComment(
    {
      taskId: run.taskId,
      author: "bitig-mcp",
      authorType: "agent",
      body: message,
    },
    { signal: context.req.raw.signal },
  );
  throw new Error(message);
}

async function authorizeCall(
  context: Context<AppEnv>,
  toolName: string,
  args: Record<string, unknown> | undefined,
): Promise<void> {
  const authenticatedRun = context.get("agentRun");
  const orgId = context.get("orgId");
  if (!orgId) throw new Error("Forbidden: organisation context and editor role required for run authorization");
  const suppliedRunId = args?.runId;
  if (!authenticatedRun && suppliedRunId !== undefined && typeof suppliedRunId !== "string") {
    throw new Error(`Tool "${toolName}" rejected: runId must be a string`);
  }
  const run =
    authenticatedRun ??
    (typeof suppliedRunId !== "string"
      ? undefined
      : await loadMcpAgentRun(context.env.DB, { orgId, runId: suppliedRunId }));
  if (!run) {
    if (suppliedRunId !== undefined)
      throw new Error(
        `Tool "${toolName}" rejected: runId does not match the current run for this task or is outside this organisation`,
      );
    return;
  }
  const role = run.roleId
    ? await loadRunRole(new T3D1Store(context.env.DB, orgId).orgRoles, orgId, run.roleId, Date.now())
    : undefined;
  const label = `Tool "${toolName}" rejected for role "${role?.name ?? run.roleId ?? "unbound"}" on run "${run.id}"`;
  if (suppliedRunId !== undefined && suppliedRunId !== run.id) {
    return rejectCall(context, run, `${label}: supplied runId does not match the authenticated run.`);
  }
  if (!run.roleId) return;
  if (!isActiveAgentRunState(run.state)) return rejectCall(context, run, `${label}: run is inactive.`);
  if (!role) return rejectCall(context, run, `${label}: role could not be resolved.`);
  if (!ALWAYS_ALLOWED_RUN_TOOLS.has(toolName) && !role.toolAllowlist.includes(toolName)) {
    return rejectCall(context, run, `${label}: tool is not in the effective role tool_allowlist.`);
  }
}

async function authorizeMessage(
  context: Context<AppEnv>,
  body: unknown,
  isBatch: boolean,
): Promise<Response | undefined> {
  const parsed = CallToolRequestSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const requestId = typeof body === "object" && body !== null && "id" in body ? body.id : undefined;
  try {
    await authorizeCall(context, parsed.data.params.name, parsed.data.params.arguments);
    return undefined;
  } catch (error) {
    const result = formatErrorResult(error);
    if (typeof requestId !== "string" && typeof requestId !== "number") return context.json(result, HTTP_FORBIDDEN);
    return context.json({ jsonrpc: "2.0", id: requestId, result }, isBatch ? HTTP_FORBIDDEN : HTTP_OK);
  }
}

/** Authorize the entire batch before dispatch so no handler runs if any call is denied. */
export async function authorizeMcpToolRequest(context: Context<AppEnv>): Promise<Response | undefined> {
  if (context.req.method !== "POST") return undefined;
  let body: unknown;
  try {
    body = await context.req.raw.clone().json();
  } catch (error) {
    if (error instanceof SyntaxError) return undefined;
    throw error;
  }
  const isBatch = Array.isArray(body);
  const messages: unknown[] = Array.isArray(body) ? body : [body];
  for (const message of messages) {
    const rejected = await authorizeMessage(context, message, isBatch);
    if (rejected) return rejected;
  }
  return undefined;
}
