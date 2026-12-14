import {
  type AgentRunState,
  deriveLiveAgentRunState,
  type T3GitMetadata,
  type T3PendingQuestion,
  T3PendingQuestionSchema,
  type T3RunSummary,
  type T3RunUsageReadout,
  type T3ThreadSummary,
  type TurnEnd,
} from "@bitig/core";
import { parseRecentRuns, parseThreadSummary, readRunUsageReadout } from "./thread-summary";
import { fetchActivityTail, isTurnWithoutWork, parseThreadStopReason, parseTurnEnd } from "./stop-reason";
import type { T3CallTool } from "./session";
import { parseThreadGitMetadata, readWorktreeBranch } from "./git-metadata";
import { firstTextField, parseItems } from "../records";

export interface T3PendingQuestionsReadout {
  pendingRequestIds: string[];
  pendingQuestions: T3PendingQuestion[];
  pendingRequestId?: string | undefined;
  /** T3 did not answer, so empty questions do not mean the thread waits on a permission (#BIT-394). */
  pendingRequestUnreadable?: boolean | undefined;
}

export interface T3LiveThreadReadout extends T3PendingQuestionsReadout {
  gitMetadata?: T3GitMetadata | undefined;
  thread?: T3ThreadSummary | undefined;
  recentRuns?: T3RunSummary[] | undefined;
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  stopReason?: string | undefined;
  /** How the latest turn ended (#BIT-459); absent while the thread is active. */
  turnEnd?: TurnEnd | undefined;
  /** Timing and provider-reported usage of the latest run, only once that run has completed (#BIT-163). */
  runUsage?: T3RunUsageReadout | undefined;
  /** The stopped turn failed before doing any work in a session carried over from an earlier turn (#BIT-336). */
  failedOnResume?: boolean | undefined;
}

const LIVE_READ_LIMIT = 5;

/** The thread's pending requests, and the questions of the first one. */
export async function readPendingQuestions(callTool: T3CallTool, threadId: string): Promise<T3PendingQuestionsReadout> {
  const listPayload = await callTool("t3_pending_request", { action: "list", threadId }).catch(() => undefined);
  if (!listPayload) return { pendingRequestIds: [], pendingQuestions: [], pendingRequestUnreadable: true };
  const pendingRequestIds = parseItems(listPayload.requestIds, (id) =>
    typeof id === "string" && id.trim().length > 0 ? id : undefined,
  );
  const [requestId] = pendingRequestIds;
  if (!requestId) return { pendingRequestIds, pendingQuestions: [] };

  const request = await callTool("t3_pending_request", { action: "read", requestId }).catch(() => undefined);
  if (!request) {
    return { pendingRequestIds, pendingQuestions: [], pendingRequestId: requestId, pendingRequestUnreadable: true };
  }
  return {
    pendingRequestIds,
    pendingQuestions: parseItems(request.questions, (question) => T3PendingQuestionSchema.safeParse(question).data),
    pendingRequestId: firstTextField(request, "requestId") ?? requestId,
  };
}

interface TurnOutcome {
  readonly stopReason?: string | undefined;
  readonly turnEnd?: TurnEnd | undefined;
  readonly failedOnResume?: boolean;
  /** A turn T3 calls completed that ended on a provider failure (#BIT-336, #BIT-421, #BIT-459) is a failed run. */
  readonly completedWithError?: boolean;
}

/** Why the turn stopped, which a cleanly finished one does not say, and its last word. */
function describeTurnEnd(
  liveState: "finished" | "failed" | "stopped",
  tail: unknown,
  fallbackItems: unknown,
): Pick<TurnOutcome, "stopReason" | "turnEnd"> {
  const turnEnd = parseTurnEnd(tail);
  if (liveState === "finished") return { stopReason: turnEnd?.isError ? turnEnd.text : undefined, turnEnd };
  const stopReason = parseThreadStopReason(tail) ?? parseThreadStopReason(fallbackItems);
  // Whatever a failed thread stopped on is its error; a stopped one may just end on a reply.
  const isFailure = liveState === "failed" && stopReason !== undefined;
  return { stopReason, turnEnd: isFailure ? { text: stopReason, isError: true } : turnEnd };
}

/** How the latest turn ended; empty while the thread is still active. */
async function readTurnOutcome(
  callTool: T3CallTool,
  threadId: string,
  input: {
    readonly liveState: AgentRunState;
    readonly thread: T3ThreadSummary | undefined;
    readonly recentRuns: readonly T3RunSummary[];
    readonly fallbackItems: unknown;
  },
): Promise<TurnOutcome> {
  const { liveState } = input;
  if (liveState !== "finished" && liveState !== "failed" && liveState !== "stopped") return {};
  const tail = await fetchActivityTail(callTool, threadId, input.thread);
  const { stopReason, turnEnd } = describeTurnEnd(liveState, tail, input.fallbackItems);
  if (stopReason === undefined) return { turnEnd };
  return {
    stopReason,
    turnEnd,
    failedOnResume: input.recentRuns.length > 1 && isTurnWithoutWork(tail),
    completedWithError: liveState === "finished",
  };
}

/** The branch comes from the worktree when the thread itself has none, e.g. on root-checkout threads. */
function withWorktreeBranch(gitMetadata: T3GitMetadata, worktreeBranch: string | undefined): T3GitMetadata {
  return typeof gitMetadata.branch === "string" || !worktreeBranch
    ? gitMetadata
    : { ...gitMetadata, branch: worktreeBranch };
}

export async function readThreadLiveStatus(callTool: T3CallTool, threadId: string): Promise<T3LiveThreadReadout> {
  const [payload, pending, worktreeBranch] = await Promise.all([
    callTool("t3_thread_read", {
      threadId,
      limit: LIVE_READ_LIMIT,
      runLimit: LIVE_READ_LIMIT,
    }),
    readPendingQuestions(callTool, threadId),
    readWorktreeBranch(callTool, threadId),
  ]);

  const thread = parseThreadSummary(payload.thread, payload.pendingBackgroundTasks);
  const recentRuns = parseRecentRuns(payload.recentRuns);
  const { stopReason, turnEnd, failedOnResume, completedWithError } = await readTurnOutcome(callTool, threadId, {
    liveState: deriveLiveAgentRunState({ thread, recentRuns, pendingRequestIds: pending.pendingRequestIds }),
    thread,
    recentRuns,
    fallbackItems: payload.items,
  });
  const failedStatus = completedWithError ? { status: "failed" } : {};
  const runUsage = readRunUsageReadout(recentRuns[0]);

  return {
    gitMetadata: withWorktreeBranch(parseThreadGitMetadata(payload.thread), worktreeBranch),
    ...(thread ? { thread: { ...thread, ...failedStatus } } : {}),
    recentRuns: recentRuns.map((run, index) => (index === 0 ? { ...run, ...failedStatus } : run)),
    ...(failedOnResume ? { failedOnResume } : {}),
    ...pending,
    ...(stopReason ? { stopReason } : {}),
    ...(turnEnd ? { turnEnd } : {}),
    ...(runUsage ? { runUsage } : {}),
  };
}
