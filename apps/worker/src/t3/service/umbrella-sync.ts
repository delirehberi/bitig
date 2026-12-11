/**
 * Sync an umbrella integration branch from the repository base branch (#BIT-335).
 * Bitig instructs the living umbrella T3 session to run git; conflicts set needsHuman.
 */
import {
  type AgentRun,
  isActiveAgentRunState,
  NotFoundError,
  type ReportUmbrellaBaseSyncInput,
  ReportUmbrellaBaseSyncInputSchema,
  resolveTaskRef,
  type SyncUmbrellaFromBaseInput,
  SyncUmbrellaFromBaseInputSchema,
  toTimestamp,
  type UmbrellaSyncStrategy,
} from "@bitig/core";
import { T3_BITIG_COMMENT_AUTHOR } from "./comment-author";
import { connectT3Host } from "./connection";
import { currentTime, makeValidationIssue, publishRun, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { labelTask } from "./umbrella-parent";

export interface SyncUmbrellaFromBaseResult {
  readonly status: "instructed";
  readonly parentTaskId: string;
  readonly label: string;
  readonly baseRef: string;
  readonly strategy: UmbrellaSyncStrategy;
  readonly branch: string;
  readonly worktreePath: string;
  readonly run: AgentRun;
  readonly instructions: string;
}

export interface ReportUmbrellaBaseSyncResult {
  readonly status: "ok" | "conflict";
  readonly run: AgentRun;
  readonly needsHuman?: string | undefined;
}

function buildSyncPrompt(input: {
  readonly label: string;
  readonly baseRef: string;
  readonly strategy: UmbrellaSyncStrategy;
  readonly branch: string;
  readonly worktreePath: string;
}): string {
  const verb = input.strategy === "rebase" ? "rebase" : "merge";
  const gitCommand =
    input.strategy === "rebase" ? `git rebase origin/${input.baseRef}` : `git merge --no-edit origin/${input.baseRef}`;
  return [
    `# Sync umbrella ${input.label} from base (${input.baseRef})`,
    "",
    `Bitig asked you to ${verb} the base branch into this umbrella's integration branch.`,
    `Work only in worktree \`${input.worktreePath}\` on branch \`${input.branch}\`.`,
    "",
    "Steps:",
    "1. Ensure the worktree is clean (commit or stash your own work first).",
    `2. \`git fetch origin ${input.baseRef}\``,
    `3. \`${gitCommand}\``,
    "4. On success: note the base tip SHA (`git rev-parse origin/" +
      input.baseRef +
      "`) and your new HEAD, then call `report_umbrella_base_sync` with status `ok`, baseRef, syncedSha (base tip), and headSha.",
    "5. On conflict: do **not** auto-resolve. Abort if needed (`git merge --abort` or `git rebase --abort` after listing conflicts), call `report_umbrella_base_sync` with status `conflict` and conflictFiles, then stop for a person.",
    "6. After a successful sync, report clean git metadata via `report_t3_git_metadata` (dirty: false).",
  ].join("\n");
}

function assertUmbrellaRunReadyForSync(run: AgentRun, label: string): { branch: string; worktreePath: string } {
  if (!isActiveAgentRunState(run.state)) {
    makeValidationIssue(
      "parentTaskId",
      `Umbrella task ${label}'s T3 session is ${run.state}; only an active session can sync from base.`,
    );
  }
  const branch = run.branch?.trim();
  const worktreePath = run.worktreePath?.trim();
  if (!branch || !worktreePath) {
    makeValidationIssue(
      "parentTaskId",
      `Umbrella task ${label} must report branch and worktreePath via report_t3_git_metadata before syncing from base.`,
    );
  }
  if (run.dirty === true || run.uncommittedChanges === true) {
    makeValidationIssue(
      "parentTaskId",
      `Umbrella task ${label} has uncommitted tracked changes. Commit or stash them and report dirty: false before syncing from base.`,
    );
  }
  return { branch, worktreePath };
}

async function loadUmbrellaRun(deps: T3ServiceDeps, parentRef: string, signal?: AbortSignal) {
  const opts = signal ? { signal } : {};
  const parentTaskId = await resolveTaskRef(deps.storage, parentRef, opts);
  const parentTask = await deps.storage.getTask(parentTaskId, opts);
  if (!parentTask) throw new NotFoundError("task", parentTaskId);
  const label = await labelTask(deps.storage, parentTask);
  const run = await deps.store.getAgentRunByTaskId(parentTaskId);
  if (!run) {
    makeValidationIssue(
      "parentTaskId",
      `Umbrella task ${label} has no T3 session. Start it in T3 before syncing from base.`,
    );
  }
  const { branch, worktreePath } = assertUmbrellaRunReadyForSync(run, label);
  return { parentTask, label, run, branch, worktreePath };
}

/** Instructs the umbrella T3 session to merge or rebase base into its integration branch. */
export async function syncUmbrellaFromBase(
  deps: T3ServiceDeps,
  input: SyncUmbrellaFromBaseInput,
  signal?: AbortSignal,
): Promise<SyncUmbrellaFromBaseResult> {
  const parsed = SyncUmbrellaFromBaseInputSchema.parse(input);
  signal?.throwIfAborted();
  const { parentTask, label, run, branch, worktreePath } = await loadUmbrellaRun(deps, parsed.parentTaskId, signal);
  const instructions = buildSyncPrompt({
    label,
    baseRef: parsed.baseRef,
    strategy: parsed.strategy,
    branch,
    worktreePath,
  });
  const now = currentTime(deps);
  const hostId = requireRecordedHostId(run.hostId);
  const mcpClient = await connectT3Host(deps, hostId, now);
  await mcpClient.sendThreadMessage({ threadId: run.threadId, prompt: instructions, signal });
  await (deps.automaticStorage ?? deps.storage).addComment(
    {
      taskId: parentTask.id,
      body: `Asked the umbrella session to ${parsed.strategy} \`${parsed.baseRef}\` into \`${branch}\`.`,
      authorType: "agent",
      author: T3_BITIG_COMMENT_AUTHOR,
    },
    { actor: T3_BITIG_COMMENT_AUTHOR },
  );
  return {
    status: "instructed",
    parentTaskId: parentTask.id,
    label,
    baseRef: parsed.baseRef,
    strategy: parsed.strategy,
    branch,
    worktreePath,
    run,
    instructions,
  };
}

function conflictNeedsHuman(baseRef: string, files: readonly string[] | undefined): string {
  const listed = files && files.length > 0 ? `: ${files.join(", ")}` : "";
  return (
    `Merge conflict while syncing from base branch \`${baseRef}\`${listed}. ` +
    `Resolve conflicts in the umbrella worktree (never auto-resolve), then call report_umbrella_base_sync with status ok.`
  );
}

async function reportConflictSync(
  deps: T3ServiceDeps,
  parentTaskId: string,
  existing: AgentRun,
  parsed: ReportUmbrellaBaseSyncInput,
): Promise<ReportUmbrellaBaseSyncResult> {
  const needsHuman = conflictNeedsHuman(parsed.baseRef, parsed.conflictFiles);
  await (deps.automaticStorage ?? deps.storage).updateTask(
    parentTaskId,
    { needsHuman },
    { actor: T3_BITIG_COMMENT_AUTHOR },
  );
  await publishRun(deps, existing);
  return { status: "conflict", run: existing, needsHuman };
}

async function reportOkSync(input: {
  readonly deps: T3ServiceDeps;
  readonly parentTaskId: string;
  readonly existing: AgentRun;
  readonly parsed: ReportUmbrellaBaseSyncInput;
}): Promise<ReportUmbrellaBaseSyncResult> {
  const { deps, parentTaskId, existing, parsed } = input;
  if (!parsed.syncedSha) {
    makeValidationIssue("syncedSha", "syncedSha (base tip) is required when status is ok.");
  }
  const now = currentTime(deps);
  const run =
    (await deps.store.updateAgentRunGitMetadata(
      parentTaskId,
      parsed.runId ?? existing.id,
      parsed.threadId ?? existing.threadId,
      {
        baseRef: parsed.baseRef,
        syncedFromBaseAt: toTimestamp(new Date(now)),
        syncedFromBaseSha: parsed.syncedSha,
        ...(parsed.headSha ? { headSha: parsed.headSha, dirty: false } : {}),
      },
      now,
    )) ?? existing;
  await publishRun(deps, run);
  return { status: "ok", run };
}

/** Records sync success (watermark) or conflict (needsHuman on the umbrella). */
export async function reportUmbrellaBaseSync(
  deps: T3ServiceDeps,
  input: ReportUmbrellaBaseSyncInput,
  signal?: AbortSignal,
): Promise<ReportUmbrellaBaseSyncResult> {
  const parsed = ReportUmbrellaBaseSyncInputSchema.parse(input);
  signal?.throwIfAborted();
  const opts = signal ? { signal } : {};
  const parentTaskId = await resolveTaskRef(deps.storage, parsed.parentTaskId, opts);
  const parentTask = await deps.storage.getTask(parentTaskId, opts);
  if (!parentTask) throw new NotFoundError("task", parentTaskId);
  const label = await labelTask(deps.storage, parentTask);
  const existing = await deps.store.getAgentRunByTaskId(parentTaskId);
  if (!existing) {
    makeValidationIssue("parentTaskId", `Umbrella task ${label} has no T3 session to record a base sync on.`);
  }
  if (parsed.status === "conflict") return reportConflictSync(deps, parentTaskId, existing, parsed);
  return reportOkSync({ deps, parentTaskId, existing, parsed });
}

/** Marks an umbrella run as present on base when the umbrella task itself finishes (#BIT-335). */
export async function markUmbrellaMergedToBase(
  deps: T3ServiceDeps,
  umbrellaTaskId: string,
  now = currentTime(deps),
): Promise<AgentRun | undefined> {
  const run = await deps.store.getAgentRunByTaskId(umbrellaTaskId);
  if (!run || run.mergedToBaseAt) return run;
  const updated = await deps.store.updateAgentRunGitMetadata(
    umbrellaTaskId,
    run.id,
    run.threadId,
    { mergedToBaseAt: toTimestamp(new Date(now)) },
    now,
  );
  await publishRun(deps, updated);
  return updated;
}
