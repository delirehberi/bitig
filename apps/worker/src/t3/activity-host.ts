import type { AgentRun } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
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
  const storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId });
  const task = await storage.getTask(run.taskId, { signal });
  if (!task) throw new Error("T3 activity task is not accessible in this organisation");
  const fetchFn = config.T3_CF_ACCESS_CLIENT_ID && config.T3_CF_ACCESS_CLIENT_SECRET
    ? createT3Fetch(fetch, { clientId: config.T3_CF_ACCESS_CLIENT_ID, clientSecret: config.T3_CF_ACCESS_CLIENT_SECRET })
    : fetch;
  const store = new T3D1Store(env.DB, orgId);
  const client = await createActiveT3McpClient({
    store, encryptionKey: config.T3_ENCRYPTION_KEY,
    hostId: run.hostId, fetchFn,
  });
  const readout = await readThreadActivity(client, run.threadId, signal);
  const previous = (await store.milestones.listStuck(run.taskId, run.id)).at(-1)?.detail;
  const millisecondsPerMinute = 60_000;
  return { ...readout,
    activity: previous?.kind === "stuck" && readout.state === "working"
      ? { ...readout.activity, stuck: { reason: previous.reason, summary: previous.summary, lines: previous.lines } } : readout.activity,
    detection: {
      events: readout.detection?.events ?? [], checklist: task.checklist ?? [],
      thresholds: { idleMs: config.T3_STUCK_IDLE_MINUTES * millisecondsPerMinute,
        editLimit: config.T3_STUCK_EDIT_LIMIT, stepMinMs: config.T3_STUCK_STEP_MINUTES * millisecondsPerMinute,
        stepMultiplier: config.T3_STUCK_STEP_MULTIPLIER },
    } };
}
