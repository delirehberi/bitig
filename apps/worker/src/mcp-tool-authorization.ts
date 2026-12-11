import type { Context } from "hono";
import { CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { formatErrorResult } from "@bitig/mcp-tools";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { isActiveAgentRunState, RUN_PROGRESS_TOOLS, type AgentRun } from "@bitig/core";
import type { AppEnv } from "./index";
import { loadMcpAgentRun } from "./mcp-run-token";
import { loadRunRole, type RunRole } from "./org-roles";

const HTTP_FORBIDDEN = 403;
const HTTP_OK = 200;
/**
 * Granted alongside every active role's allowlist: project memory (#BIT-228, #BIT-233, #BIT-240), asking
 * a person for approval, which only ever pauses a run (#BIT-238), and the progress tools every launch
 * prompt requires (#BIT-410).
 */
export const ALWAYS_ALLOWED_RUN_TOOLS: ReadonlySet<string> = new Set([
  "memory_search",
  "memory_get",
  "memory_verify",
  "request_approval",
  ...RUN_PROGRESS_TOOLS,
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

interface ToolCall {
  readonly toolName: string;
  readonly suppliedRunId: unknown;
}

/** The authenticated run, else the run an organisation token names; undefined when the call has none. */
async function findCallRun(
  context: Context<AppEnv>,
  orgId: string,
  { toolName, suppliedRunId }: ToolCall,
): Promise<AgentRun | undefined> {
  const authenticatedRun = context.get("agentRun");
  if (authenticatedRun) return authenticatedRun;
  if (suppliedRunId === undefined) return undefined;
  if (typeof suppliedRunId !== "string") throw new Error(`Tool "${toolName}" rejected: runId must be a string`);
  const run = await loadMcpAgentRun(context.env.DB, { orgId, runId: suppliedRunId });
  if (!run) {
    throw new Error(
      `Tool "${toolName}" rejected: runId does not match the current run for this task or is outside this organisation`,
    );
  }
  return run;
}

/** Why a role-bound run may not make the call, or undefined when it may. */
function rolePolicyViolation(run: AgentRun, role: RunRole | undefined, toolName: string): string | undefined {
  if (!isActiveAgentRunState(run.state)) return "run is inactive.";
  if (!role) return "role could not be resolved.";
  if (ALWAYS_ALLOWED_RUN_TOOLS.has(toolName) || role.toolAllowlist.includes(toolName)) return undefined;
  return "tool is not in the effective role tool_allowlist.";
}

async function findRunRole(
  context: Context<AppEnv>,
  orgId: string,
  roleId: string | undefined,
): Promise<RunRole | undefined> {
  if (!roleId) return undefined;
  return loadRunRole(new T3D1Store(context.env.DB, orgId).orgRoles, orgId, roleId, Date.now());
}

async function authorizeCall(context: Context<AppEnv>, call: ToolCall): Promise<void> {
  const orgId = context.get("orgId");
  if (!orgId) throw new Error("Forbidden: organisation context and editor role required for run authorization");
  const run = await findCallRun(context, orgId, call);
  if (!run) return;
  const role = await findRunRole(context, orgId, run.roleId);
  const label = `Tool "${call.toolName}" rejected for role "${role?.name ?? run.roleId ?? "unbound"}" on run "${run.id}"`;
  if (call.suppliedRunId !== undefined && call.suppliedRunId !== run.id) {
    return rejectCall(context, run, `${label}: supplied runId does not match the authenticated run.`);
  }
  if (!run.roleId) return;
  const violation = rolePolicyViolation(run, role, call.toolName);
  if (violation) return rejectCall(context, run, `${label}: ${violation}`);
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
    const { name, arguments: args } = parsed.data.params;
    await authorizeCall(context, { toolName: name, suppliedRunId: args?.runId });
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
