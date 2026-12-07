import { env } from "cloudflare:workers";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type AgentRun, type Task } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { continueAfterStop, resumeLimitedRun, type FailoverDeps } from "../../src/failover/continue";
import { createFailoverRuntime } from "./failover-runtime";

export const HOST = "host-failover";

export const START = Date.parse("2026-12-03T10:00:00.000Z");

export const HOUR_MS = 60 * 60_000;

const AUTHOR = "bitig";

/** Default chain order is Claude, then OpenAI, then Gemini; instances of one family keep their listed order. */
export const MODELS = [
  { providerInstanceId: "claudeAgent", model: "claude-opus" },
  { providerInstanceId: "claudeBackup", model: "claude-opus-backup" },
  { providerInstanceId: "codex", model: "gpt-codex", options: [{ id: "reasoningEffort", value: "high" }] },
  { providerInstanceId: "antigravity", model: "gemini-pro" },
] as const;

export const USAGE_LIMIT_TEXT = "Claude usage limit reached. This turn is paused until the limit resets in 2h.";

export const UNKNOWN_RESET_LIMIT_TEXT = "You've hit your usage limit.";

export const TRANSIENT_TEXT = "API Error: 529 overloaded";

export const NOT_FOUND_TEXT = "Requested entity was not found.";

export const NEON = { providerInstanceId: "antigravity", model: "gemini-4-neon" } as const;

type Runtime = ReturnType<typeof createFailoverRuntime>;

interface Fixture {
  deps: FailoverDeps;
  runtime: Runtime;
  store: T3D1Store;
  storage: D1Storage;
  task: Task;
  advance(milliseconds: number): void;
  now(): number;
  read(): Promise<AgentRun>;
  /** Stores the run as stopped, the way a live poll does, and hands the stop to failover. */
  stop(text: string): Promise<AgentRun | undefined>;
  /** Runs the scheduled step of a `limited` run once it is due. */
  resumeWhenDue(): Promise<AgentRun>;
}

export async function setup(
  models: readonly ((typeof MODELS)[number] | typeof NEON)[] = MODELS,
  launchedOn: { providerInstanceId: string; model: string } = {
    providerInstanceId: "claudeAgent",
    model: "claude-opus",
  },
): Promise<Fixture> {
  const storage = new D1Storage(env.DB);
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const project = await storage.createProject({ name: `Failover ${defaultIdGenerator()}` });
  const created = await storage.saveTask({ projectId: project.id, title: "Continue safely" });
  await env.DB.prepare("UPDATE tasks SET pending_approval = 0, status = 'in_progress' WHERE id = ?")
    .bind(created.id)
    .run();
  const task = (await storage.getTask(created.id)) ?? created;

  let clock = START;
  await store.saveAgentRun({
    id: defaultIdGenerator(),
    taskId: task.id,
    hostId: HOST,
    t3ProjectId: "t3-project",
    threadId: "thread-1",
    state: "working",
    ...launchedOn,
    modelOptions: [{ id: "effort", value: "high" }],
    modelSource: "profile_level",
    levelKey: "strong",
    workspaceStrategy: "worktree",
    startedAt: clock,
    updatedAt: clock,
  });
  for (const entry of models) {
    await store.providerFailover.setModelLevel({
      hostId: HOST,
      providerInstanceId: entry.providerInstanceId,
      model: entry.model,
      options: "options" in entry ? entry.options.map((option) => ({ ...option })) : null,
      levelKey: "strong",
      rank: 0,
      status: "confirmed",
      source: "manual",
      now: clock,
    });
  }

  const runtime = createFailoverRuntime();
  const deps: FailoverDeps = { store, storage, runtime, commentAuthor: AUTHOR, now: () => clock };
  const read = async (): Promise<AgentRun> => {
    const run = await store.getAgentRunByTaskId(task.id);
    if (!run) throw new Error("Missing test run");
    return run;
  };
  return {
    deps,
    runtime,
    store,
    storage,
    task,
    advance: (milliseconds) => {
      clock += milliseconds;
    },
    now: () => clock,
    read,
    stop: async (text) => {
      clock += 1_000;
      const stopped = await store.updateAgentRunState(task.id, { state: "failed", now: clock });
      if (!stopped) throw new Error("Missing test run");
      return continueAfterStop(deps, stopped, text);
    },
    resumeWhenDue: async () => {
      const run = await read();
      if (run.resumeAt) clock = Math.max(clock, Date.parse(run.resumeAt));
      return resumeLimitedRun(deps, run);
    },
  };
}

export async function health(store: T3D1Store, now: number) {
  return store.providerFailover.listActiveProviderHealth(HOST, now);
}

export async function comments(storage: D1Storage, taskId: string): Promise<string[]> {
  return (await storage.getComments(taskId)).map((comment) => comment.body);
}
