import type { AgentRun, RunMilestone, RunStuck } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";

export async function saveStuckMilestone(input: {
  readonly env: Env;
  readonly orgId: string;
  readonly run: AgentRun;
  readonly alert: RunStuck;
  readonly signal: AbortSignal;
}): Promise<RunMilestone | undefined> {
  const { env, orgId, run, alert, signal } = input;
  const storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId });
  if (!(await storage.getTask(run.taskId, { signal }))) throw new Error("Stuck alert task is not accessible");
  const store = new T3D1Store(env.DB, orgId);
  const current = await store.getAgentRunByTaskId(run.taskId);
  signal.throwIfAborted();
  if (current?.id !== run.id || current.state !== "working") return undefined;
  return store.milestones.saveStuck({ run, detail: { kind: "stuck", ...alert }, now: Date.now() });
}
