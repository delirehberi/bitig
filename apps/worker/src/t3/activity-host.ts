import type { AgentRun } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { parseConfig } from "../config";
import { createT3Fetch } from "./client";
import { createActiveT3McpClient } from "./service";
import { readThreadActivity } from "./activity-read";

export async function readRunActivity(input: {
  readonly env: Env;
  readonly orgId: string;
  readonly run: AgentRun;
  readonly signal: AbortSignal;
}) {
  const { env, orgId, run, signal } = input;
  const config = parseConfig(env);
  const fetchFn = config.T3_CF_ACCESS_CLIENT_ID && config.T3_CF_ACCESS_CLIENT_SECRET
    ? createT3Fetch(fetch, { clientId: config.T3_CF_ACCESS_CLIENT_ID, clientSecret: config.T3_CF_ACCESS_CLIENT_SECRET })
    : fetch;
  const client = await createActiveT3McpClient({
    store: new T3D1Store(env.DB, orgId), encryptionKey: config.T3_ENCRYPTION_KEY,
    hostId: run.hostId, fetchFn,
  });
  return readThreadActivity(client, run.threadId, signal);
}
