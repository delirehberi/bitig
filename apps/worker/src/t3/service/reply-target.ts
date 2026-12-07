import {
  type AgentRun,
  type Comment,
  NotFoundError,
  resolveTaskRef,
  type T3ModelSelection,
  type Task,
} from "@bitig/core";
import { currentTime, makeValidationIssue, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { connectT3Host, ifT3Reachable, requireT3ConnectionForQueue } from "./connection";
import { omitFalsy } from "../records";
import { loadHandoffContext } from "../handoff-context";
import type { T3McpClient } from "../client/client";

export interface ReplyToTaskT3RunInput {
  body: string;
  author?: string | undefined;
  modelSelection?: T3ModelSelection | undefined;
  /**
   * When true, settles the existing T3 thread and launches a fresh checkpoint-seeded T3 thread
   * for the follow-up reply instead of reusing the long-running thread (#BIT-165).
   */
  freshSession?: boolean | undefined;
  actor: string;
}

export interface ReplyToTaskT3RunResult {
  comment: Comment;
  /** The "Model switched from X to Y" comment, when the reply switched the thread's model. */
  switchComment?: Comment | undefined;
  run: AgentRun;
}

/** The run a reply goes to. `mcpClient` is missing while its host is unreachable. */
export interface ReplyTarget {
  readonly task: Task;
  readonly run: AgentRun;
  readonly hostId: string;
  readonly mcpClient: T3McpClient | undefined;
  readonly now: number;
  /** The confirmed handoff to the run's role, if the task has one (#BIT-235). */
  readonly handoffPacket: string | undefined;
}

export async function resolveReplyTarget(deps: T3ServiceDeps, taskRef: string): Promise<ReplyTarget> {
  const taskId = await resolveTaskRef(deps.storage, taskRef);
  const task = await deps.storage.getTask(taskId);
  if (!task) throw new NotFoundError("task", taskId);
  const run = await deps.store.getAgentRunByTaskId(task.id);
  if (!run) {
    makeValidationIssue("taskId", "This task has no T3 thread. Start it in T3 first.");
  }
  const handoffPacket = await loadHandoffContext(deps, task);
  if (handoffPacket && task.roleId !== run.roleId) {
    makeValidationIssue(
      "roleId",
      "Start a new run for the confirmed role; the previous role's thread cannot be continued.",
    );
  }

  const hostId = requireRecordedHostId(run.hostId);
  await requireT3ConnectionForQueue({ store: deps.store, encryptionKey: deps.encryptionKey, hostId });
  const now = currentTime(deps);
  const connected = await ifT3Reachable(() => connectT3Host(deps, hostId, now));
  return { task, run, hostId, mcpClient: connected?.value, now, handoffPacket };
}

export async function addReplyComment(
  deps: T3ServiceDeps,
  taskId: string,
  { body, author, actor }: ReplyToTaskT3RunInput,
): Promise<Comment> {
  return deps.storage.addComment({ taskId, body, authorType: "human", ...omitFalsy({ author }) }, { actor });
}
