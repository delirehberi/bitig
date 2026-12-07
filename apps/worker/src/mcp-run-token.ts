import { z } from "zod";
import { IdSchema, type AgentRun } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { timingSafeEqualString } from "./auth-crypto";

export const MCP_RUN_TOKEN_PREFIX = "bitig_run_";
const MIN_SIGNING_SECRET_LENGTH = 32;
const MAX_TOKEN_LENGTH = 2048;
const SIGNATURE_SEPARATOR = ".";
const RunIdentitySchema = z.strictObject({ runId: IdSchema, orgId: IdSchema });
export type McpRunIdentity = z.output<typeof RunIdentitySchema>;

async function signatureFor(payload: string, secret: string): Promise<string> {
  if (secret.length < MIN_SIGNING_SECRET_LENGTH) {
    throw new Error("T3_ENCRYPTION_KEY must be configured to issue run-scoped MCP credentials");
  }
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(`${MCP_RUN_TOKEN_PREFIX}${payload}`));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}

/** For trusted launch-time MCP configuration only; never persist this bearer credential in prompts or comments. */
export async function mintMcpRunToken(identity: McpRunIdentity, secret: string): Promise<string> {
  const payload = btoa(JSON.stringify(RunIdentitySchema.parse(identity)));
  return `${MCP_RUN_TOKEN_PREFIX}${payload}${SIGNATURE_SEPARATOR}${await signatureFor(payload, secret)}`;
}

/** The payload and signature of a well-formed token, before the signature is checked. */
function splitRunToken(token: string): { payload: string; signature: string } | undefined {
  if (!token.startsWith(MCP_RUN_TOKEN_PREFIX) || token.length > MAX_TOKEN_LENGTH) return undefined;
  const [payload, signature, extra] = token.slice(MCP_RUN_TOKEN_PREFIX.length).split(SIGNATURE_SEPARATOR);
  if (!payload || !signature || extra !== undefined) return undefined;
  return { payload, signature };
}

export async function verifyMcpRunToken(token: string, secret: string): Promise<McpRunIdentity | undefined> {
  const parts = splitRunToken(token);
  if (!parts || secret.length < MIN_SIGNING_SECRET_LENGTH) return undefined;
  if (!(await timingSafeEqualString(parts.signature, await signatureFor(parts.payload, secret)))) return undefined;
  try {
    const parsed = RunIdentitySchema.safeParse(JSON.parse(atob(parts.payload)));
    return parsed.success ? parsed.data : undefined;
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof DOMException) return undefined;
    throw error;
  }
}

/** Resolve tenant ownership in D1 before using the store's canonical run mapping. */
export async function loadMcpAgentRun(db: D1Database, identity: McpRunIdentity): Promise<AgentRun | undefined> {
  const row = await db
    .prepare(
      `SELECT agent_runs.task_id AS taskId FROM agent_runs
     JOIN tasks ON tasks.id = agent_runs.task_id
     JOIN projects ON projects.id = tasks.project_id
     WHERE agent_runs.id = ? AND projects.org_id = ? LIMIT 1`,
    )
    .bind(identity.runId, identity.orgId)
    .first<{ taskId: string }>();
  if (!row) return undefined;
  const run = await new T3D1Store(db, identity.orgId).getAgentRunByTaskId(row.taskId);
  return run?.id === identity.runId ? run : undefined;
}
