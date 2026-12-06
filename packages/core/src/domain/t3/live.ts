import { z } from "zod";
import type { TaskActorSchema } from "../schemas";
import type { Task } from "../types";
import type { ProviderHealthEntry, T3ContinueModelOption } from "../provider-failover";
import { BitigError, ERROR_CODES } from "../errors";
import type { AgentRunChild } from "../run-profile";
import { type AgentRun, AgentRunSchema } from "./agent-run";
import type { T3GitMetadata } from "./git";
import { type T3ModelSelection, T3ModelSelectionSchema } from "./models";
import { type ActiveAgentRunState, AgentRunStateSchema } from "./run-states";

export const T3PendingQuestionOptionSchema = z.strictObject({
  label: z.string().trim().min(1).max(500),
  description: z.string().trim().max(1000).exactOptional(),
});

export const T3PendingQuestionItemSchema = z.strictObject({
  id: z.string().trim().min(1).max(200),
  header: z.string().trim().max(200).exactOptional(),
  question: z.string().trim().min(1).max(4000),
  options: z.array(T3PendingQuestionOptionSchema).exactOptional(),
  multiSelect: z.boolean().exactOptional(),
  allowCustomAnswer: z.boolean().exactOptional(),
  required: z.boolean().exactOptional(),
});

export const T3PendingQuestionSchema = T3PendingQuestionItemSchema;
export type T3PendingQuestion = z.output<typeof T3PendingQuestionItemSchema>;
export type TaskActor = z.output<typeof TaskActorSchema>;

/** Prefix T3 gives synthetic PR-watch entries in `pendingBackgroundTasks` (#BIT-280). */
export const T3_PULL_REQUEST_WATCH_TASK_PREFIX = "pull-request-watch:";

/** Whether a `pendingBackgroundTasks` entry ID is a synthetic T3 pull-request watch (#BIT-280). */
export function isPullRequestWatchBackgroundTaskId(taskId: string): boolean {
  return taskId.startsWith(T3_PULL_REQUEST_WATCH_TASK_PREFIX);
}

/** A background task still running on a T3 thread (`pendingBackgroundTasks`, #BIT-280). */
export interface T3PendingBackgroundTask {
  readonly taskId: string;
  readonly kind?: string | undefined;
  readonly description?: string | undefined;
  readonly awaited?: boolean | undefined;
}

export interface T3ThreadSummary {
  readonly status?: string | undefined;
  readonly pendingRequestCount?: number | undefined;
  readonly activeRunId?: string | null | undefined;
  readonly itemCount?: number | undefined;
  readonly pendingBackgroundTasks?: readonly T3PendingBackgroundTask[] | undefined;
}

export interface T3RunSummary {
  readonly status?: string | undefined;
  readonly state?: string | undefined;
  /** ISO timestamp the run started, when T3 reports it (#BIT-163). */
  readonly startedAt?: string | undefined;
  /** ISO timestamp the run completed; absent while the run is still in progress (#BIT-163). */
  readonly completedAt?: string | undefined;
}

/** Timing captured from a completed T3 run, persisted on `agent_runs` (#BIT-163). */
export interface T3RunUsageReadout {
  readonly elapsedMs?: number | undefined;
}

/** Max length of a thread stop/failure reason summary extracted from T3 (#BIT-132). */
export const T3_STOP_REASON_MAX = 500;

export interface T3TaskRunLiveResponse {
  /** Persisted Git/PR metadata is included on `run`, including when the host is offline. */
  readonly run: AgentRun | null;
  /** Updated task when the live check or response mutated task state such as `needsHuman` (#BIT-255). */
  readonly task?: Task | undefined;
  readonly pendingRequestId?: string | undefined;
  readonly pendingQuestions: T3PendingQuestion[];
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  readonly stopReason?: string | undefined;
  /**
   * When a run ended `failed` or the task has `needsHuman` set and a higher level exists in the
   * organisation's ordered run levels, offers "Retry on the next level up" to a person (#BIT-187).
   */
  readonly nextLevelUp?:
    | {
        readonly key: string;
        readonly label: string;
        readonly description: string;
        readonly order: number;
        readonly selection?: T3ModelSelection | undefined;
      }
    | undefined;
  /**
   * Confirmed models on the run's host at the same level or above, offered in the "Continue on …"
   * picker when a run is paused or stopped (#BIT-301).
   */
  readonly continueOptions?: readonly T3ContinueModelOption[] | undefined;
}

/** Response from `POST /api/tasks/:id/t3-run/resume` ("Resume now", #BIT-301). */
export interface T3ResumeRunResponse extends T3TaskRunLiveResponse {
  readonly resumed: boolean;
  readonly message?: string | undefined;
}

/** Response from `GET /api/t3/provider-health` (#BIT-301). */
export interface T3ProviderHealthResponse {
  readonly entries: readonly ProviderHealthEntry[];
}

/** Request body for `POST /api/tasks/:id/t3-run/continue` ("Continue on …", #BIT-301). */
export const ContinueT3RunInputSchema = z.strictObject({
  selection: T3ModelSelectionSchema,
});
export type ContinueT3RunInput = z.input<typeof ContinueT3RunInputSchema>;

export interface T3ThreadListItem {
  readonly threadId: string;
  readonly projectId?: string | undefined;
  readonly title?: string | undefined;
  readonly link?: string | undefined;
  readonly status?: string | undefined;
  /** T3 may omit this from list items; read the thread before trusting an absent value (#BIT-218). */
  readonly pendingRequestCount?: number | undefined;
  /** T3 may omit this from list items; read the thread before trusting an absent value (#BIT-218). */
  readonly activeRunId?: string | null | undefined;
  /** Non-PR-watch background tasks still running on the thread; T3 may omit this from list items (#BIT-280). */
  readonly pendingBackgroundTasks?: readonly T3PendingBackgroundTask[] | undefined;
  /** The thread's most recent run ID, when T3 reports it in the list (#BIT-218). */
  readonly latestRunId?: string | null | undefined;
  readonly settled?: boolean | undefined;
  readonly model?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly updatedAt?: string | undefined;
  readonly gitMetadata?: T3GitMetadata | undefined;
}

export interface T3ProjectActiveSession {
  readonly threadId: string;
  readonly projectId: string;
  readonly hostId?: string | undefined;
  readonly t3ProjectId: string;
  readonly state: ActiveAgentRunState;
  readonly taskId?: string | undefined;
  readonly title?: string | undefined;
  readonly link?: string | undefined;
  readonly model?: string | undefined;
  readonly updatedAt?: string | undefined;
  /** The child task this session waits on while `waiting_subagent` (#BIT-141). */
  readonly waitingForTaskId?: string | undefined;
  /**
   * True when the session's host could not be reached on the last read, so the session is the
   * last known state and may be out of date (#BIT-218).
   */
  readonly stale?: boolean | undefined;
}

/** The active T3 session that already runs in a project's root checkout (#BIT-134). */
export interface T3WorkspaceBusySession {
  readonly threadId: string;
  readonly state: ActiveAgentRunState;
  readonly taskId?: string | undefined;
  readonly taskCode?: string | undefined;
  readonly title?: string | undefined;
  readonly link?: string | undefined;
}

/**
 * Refuses a T3 launch in the project root (`workspaceStrategy: "root"`) while another active
 * session already runs there: two agents editing one checkout overwrite each other's changes.
 */
export class T3WorkspaceBusyError extends BitigError {
  readonly session: T3WorkspaceBusySession;

  constructor(session: T3WorkspaceBusySession, options?: ErrorOptions) {
    const label = session.taskCode ?? session.title ?? session.threadId;
    super(
      ERROR_CODES.workspaceBusy,
      `Another T3 session (${label}) is ${session.state.replaceAll("_", " ")} in this project's root checkout. ` +
        "Start this task in an isolated git worktree, or wait until that session finishes.",
      options,
    );
    this.name = "T3WorkspaceBusyError";
    this.session = session;
  }
}

/** A connected T3 host that could not be read during a live runs poll (#BIT-218). */
export interface T3RunsLiveHostError {
  readonly hostId: string;
  readonly message: string;
}

export interface T3RunsLiveResponse {
  readonly runs: AgentRun[];
  readonly activeSessions?: T3ProjectActiveSession[] | undefined;
  readonly umbrellaChildren?: AgentRunChild[] | undefined;
  /** Hosts that failed this poll; their sessions are last known values marked `stale` (#BIT-218). */
  readonly hostErrors?: T3RunsLiveHostError[] | undefined;
}

export const T3PendingQuestionRequestSchema = z.strictObject({
  requestId: z.string().trim().min(1).max(256),
  questions: z.array(T3PendingQuestionItemSchema),
});

export type T3PendingQuestionRequest = z.output<typeof T3PendingQuestionRequestSchema>;

export const AgentRunLiveStatusSchema = z.strictObject({
  run: AgentRunSchema.nullable(),
  liveState: AgentRunStateSchema.exactOptional(),
  threadStatus: z.string().exactOptional(),
  pendingQuestions: z.array(T3PendingQuestionRequestSchema).exactOptional(),
  hasPendingApproval: z.boolean().exactOptional(),
  lastAssistantMessage: z.string().exactOptional(),
  error: z.string().exactOptional(),
});

export type AgentRunLiveStatus = z.output<typeof AgentRunLiveStatusSchema>;
