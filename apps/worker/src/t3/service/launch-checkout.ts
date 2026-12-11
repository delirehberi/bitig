import { type AgentRun, T3_ACTIVE_THREAD_STATUSES, type T3GitMetadata, type T3ThreadSummary } from "@bitig/core";
import type { T3McpClient } from "../client/client";
import { liveThreadState } from "./thread-state";
import { makeValidationIssue, publishRun, type T3ServiceDeps } from "./deps";
import { isPlaceholderThreadId, type QueuedLaunchPayload } from "./queue-payloads";
import { omitUndefined } from "../records";

const LIVE_THREAD_STATUSES = new Set<string>(T3_ACTIVE_THREAD_STATUSES);

/** Git fields a relaunch must keep until the new session reports its own. */
export function recordedGitMetadata(run: AgentRun | undefined): T3GitMetadata | undefined {
  if (!run) return undefined;
  const metadata = omitUndefined({
    branch: run.branch,
    headSha: run.headSha,
    worktreePath: run.worktreePath,
    dirty: run.dirty,
    uncommittedChanges: run.uncommittedChanges,
    changedPaths: run.changedPaths,
    diffStat: run.diffStat,
    pullRequestUrls: run.pullRequestUrls,
  });
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

/** Writes prior git metadata back onto a replacement run so a failed launch cannot erase it (#BIT-422). */
export async function preserveRecordedGit(
  deps: T3ServiceDeps,
  run: Pick<AgentRun, "taskId" | "id" | "threadId">,
  prior: T3GitMetadata | undefined,
  now: number,
): Promise<void> {
  if (!prior) return;
  await deps.store.updateAgentRunGitMetadata(run.taskId, run.id, run.threadId, prior, now);
}

function threadIsLive(thread: T3ThreadSummary | undefined, liveState: string): boolean {
  const status = thread?.status?.trim();
  if (status) return LIVE_THREAD_STATUSES.has(status);
  return liveState === "working" || liveState === "waiting_for_approval" || liveState === "queued";
}

/**
 * Refuses a relaunch while a failed/stopped run's T3 thread is mid-turn again (#BIT-422).
 * Finished/working Bitig runs use other guards and settle on replace; only the resume race needs this.
 */
export async function assertPriorThreadIdle(
  mcpClient: T3McpClient,
  prior:
    { readonly threadId: string; readonly link?: string | undefined; readonly state?: string | undefined } | undefined,
): Promise<void> {
  if (!prior || isPlaceholderThreadId(prior.threadId)) return;
  if (prior.state !== "failed" && prior.state !== "stopped") return;
  const live = await mcpClient.readThreadLiveStatus(prior.threadId);
  const state = liveThreadState(live);
  if (!threadIsLive(live.thread, state)) return;
  const link = prior.link?.trim();
  const where = link ? ` (${link})` : ` (thread ${prior.threadId})`;
  makeValidationIssue(
    "taskId",
    `This task's earlier T3 thread is ${state.replaceAll("_", " ")} again${where}. Wait for that session instead of starting another one.`,
  );
}

/** The thread a queued relaunch still plans to settle, when that is not a Bitig placeholder. */
export function priorThreadToSettle(
  payload: Pick<QueuedLaunchPayload, "settleThreadId" | "settleThreadPriorState">,
  existingRun: AgentRun | undefined,
): { readonly threadId: string; readonly link?: string | undefined; readonly state?: string | undefined } | undefined {
  if (payload.settleThreadId && !isPlaceholderThreadId(payload.settleThreadId)) {
    return {
      threadId: payload.settleThreadId,
      link: existingRun?.link,
      state: payload.settleThreadPriorState,
    };
  }
  if (existingRun && !isPlaceholderThreadId(existingRun.threadId)) return existingRun;
  return undefined;
}

/** Points the run back at the prior thread when a queued relaunch is refused because that thread is live. */
export async function restorePriorLiveThread(
  deps: T3ServiceDeps,
  payload: Pick<QueuedLaunchPayload, "settleThreadId">,
  taskId: string,
  now: number,
): Promise<void> {
  const prior = priorThreadToSettle(payload, await deps.store.getAgentRunByTaskId(taskId));
  if (!prior) return;
  const restored =
    (await deps.store.updateAgentRunState(taskId, {
      state: "working",
      threadId: prior.threadId,
      ...(prior.link ? { link: prior.link } : {}),
      now,
    })) ?? undefined;
  await publishRun(deps, restored);
}

interface WorktreeRef {
  readonly name?: string | undefined;
  readonly worktreePath?: string | undefined;
}

function parseWorktreeRefs(payload: Record<string, unknown>): WorktreeRef[] {
  const { refs } = payload;
  if (!Array.isArray(refs)) return [];
  return refs.flatMap((ref) => {
    if (!ref || typeof ref !== "object") return [];
    const record = ref as Record<string, unknown>;
    const name = typeof record.name === "string" ? record.name.trim() : undefined;
    const worktreePath = typeof record.worktreePath === "string" ? record.worktreePath.trim() : undefined;
    return name || worktreePath ? [{ ...(name ? { name } : {}), ...(worktreePath ? { worktreePath } : {}) }] : [];
  });
}

/** Local refs for the thread's repo, or `undefined` when T3 did not answer. */
async function listLocalWorktreeRefs(
  mcpClient: T3McpClient,
  threadId: string | undefined,
): Promise<WorktreeRef[] | undefined> {
  return mcpClient.withSession(async (callTool) => {
    try {
      const payload = await callTool("t3_worktree_list", {
        ...(threadId && !isPlaceholderThreadId(threadId) ? { threadId } : {}),
        refKind: "local",
        limit: 200,
      });
      return parseWorktreeRefs(payload);
    } catch {
      return undefined;
    }
  });
}

function missingWorktreeMessage(run: AgentRun, branch: string | undefined): string {
  const path = run.worktreePath?.trim();
  if (path && branch) {
    return (
      `The earlier worktree at ${path} is gone, but branch ${branch} still exists. ` +
      `Recreate that worktree on ${branch} (or remove the branch), then restart the task. ` +
      `Bitig will not create a second worktree or delete the branch.`
    );
  }
  if (branch) {
    return (
      `Branch ${branch} still exists but Bitig has no recorded worktree path to reuse. ` +
      `Attach or recreate the worktree for that branch, report its path via report_t3_git_metadata, then restart.`
    );
  }
  return (
    `The earlier worktree at ${path ?? "(unknown path)"} is gone. ` +
    `Restore it or clear the recorded path before restarting; Bitig will not create a replacement worktree automatically.`
  );
}

function recordedCheckout(
  worktreePath: string | undefined,
  branch: string | undefined,
): { readonly worktreePath: string; readonly branch?: string | undefined } | undefined {
  return worktreePath ? { worktreePath, ...(branch ? { branch } : {}) } : undefined;
}

function matchExistingWorktree(
  run: AgentRun,
  refs: readonly WorktreeRef[],
  worktreePath: string | undefined,
  branch: string | undefined,
): { readonly worktreePath: string; readonly branch?: string | undefined } | undefined {
  if (worktreePath) {
    const matched = refs.find((ref) => ref.worktreePath === worktreePath);
    if (matched) return { worktreePath, branch: matched.name ?? branch };
  }
  if (branch && refs.some((ref) => ref.name === branch)) {
    makeValidationIssue("taskId", missingWorktreeMessage(run, branch));
  }
  return undefined;
}

/**
 * When a prior run recorded a worktree that still exists, relaunch there (#BIT-422).
 * Resolves `undefined` when there is nothing to reuse (first launch, or no recorded checkout).
 */
export async function resolveExistingWorktree(
  mcpClient: T3McpClient | undefined,
  run: AgentRun | undefined,
): Promise<{ readonly worktreePath: string; readonly branch?: string | undefined } | undefined> {
  const worktreePath = run?.worktreePath?.trim();
  const branch = run?.branch?.trim();
  if (!run || (!worktreePath && !branch)) return undefined;
  if (!mcpClient) return recordedCheckout(worktreePath, branch);

  const refs = await listLocalWorktreeRefs(mcpClient, run.threadId);
  if (refs === undefined) return recordedCheckout(worktreePath, branch);
  return matchExistingWorktree(run, refs, worktreePath, branch);
}
