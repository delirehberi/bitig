import type { Context } from "hono";
import { isActiveAgentRunState } from "@bitig/core";
import type { AppEnv } from "./index";
import { loadMcpAgentRun, verifyMcpRunToken } from "./mcp-run-token";

export async function authenticateMcpRun(context: Context<AppEnv>, token: string): Promise<string | undefined> {
  const identity = await verifyMcpRunToken(token, context.get("config").T3_ENCRYPTION_KEY);
  if (!identity) return undefined;
  const run = await loadMcpAgentRun(context.env.DB, identity);
  if (!run || !isActiveAgentRunState(run.state)) return undefined;
  context.set("agentRun", run);
  context.set("orgId", identity.orgId);
  context.set("orgRole", "editor");
  return identity.orgId;
}
