import type {
  RunProfileSource,
  T3ModelSelection,
  WorkQueue,
  WorkQueueClassification,
  WorkQueueEntry,
  WorkQueueUnknownKey,
  WorkQueueWaveSkip,
} from "@bitig/core";
import type { D1WorkQueueStore } from "@bitig/storage-d1";
import type { T3ServiceDeps } from "../../t3/service";
import type { WorkQueueFallbackStatus } from "../parse-fallback";

export interface WorkQueueServiceDeps {
  readonly t3: T3ServiceDeps;
  readonly queueStore: D1WorkQueueStore;
  readonly idGenerator?: (() => string) | undefined;
}

/** The signed-in person a queue action is attributed to. */
export interface WorkQueueActor {
  readonly id: string;
  readonly name: string;
  readonly avatarUrl?: string | undefined;
}

export interface WorkQueueRunChoice {
  readonly level: string | null;
  readonly providerInstanceId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  /** Who chose the level: a stored profile's source, or `default` when no profile decided it. */
  readonly source: RunProfileSource | "default";
  /** `default, not routed` when the level is a fallback rather than a profile or router choice. */
  readonly note?: string | undefined;
  /** The exact selection snapshotted on the queue entry at confirm time. */
  readonly selection: T3ModelSelection | null;
}

export interface WorkQueuePlanRow {
  readonly code: string;
  readonly raw: string;
  readonly classification: WorkQueueClassification;
  /** Whether confirming now would put this task on the queue. */
  readonly queueable: boolean;
  readonly taskId?: string | undefined;
  readonly title?: string | undefined;
  readonly projectId?: string | undefined;
  readonly isUmbrella?: boolean | undefined;
  /** Codes or text the classification refers to (blockers, the parent, the needs-human note). */
  readonly related?: readonly string[] | undefined;
  readonly run?: WorkQueueRunChoice | undefined;
}

interface WorkQueuePlanWaveView {
  readonly number: number;
  readonly codes: readonly string[];
  readonly skipped: readonly WorkQueueWaveSkip[];
}

export interface WorkQueuePlanLaneView {
  readonly projectId: string;
  readonly projectKey: string;
  readonly projectName: string;
  readonly needsQueueUmbrella: boolean;
  readonly codes: readonly string[];
  readonly waves: readonly WorkQueuePlanWaveView[];
}

interface WorkQueueParseView {
  readonly items: readonly { readonly code: string; readonly raw: string }[];
  readonly unknownKeys: readonly WorkQueueUnknownKey[];
  readonly unparsed: readonly string[];
  readonly warnings: readonly string[];
  readonly fallback: WorkQueueFallbackStatus;
}

export interface WorkQueueRoutingSummary {
  /** Whether the organisation's AI router is configured and enabled. */
  readonly enabled: boolean;
  readonly attempted: number;
  readonly failed: number;
}

export interface WorkQueuePlanView {
  readonly parse: WorkQueueParseView;
  readonly rows: readonly WorkQueuePlanRow[];
  readonly lanes: readonly WorkQueuePlanLaneView[];
  readonly routing: WorkQueueRoutingSummary;
}

export interface WorkQueueEntryView extends WorkQueueEntry {
  readonly taskCode?: string | undefined;
  readonly taskTitle?: string | undefined;
}

export interface WorkQueueView extends WorkQueue {
  readonly entries: readonly WorkQueueEntryView[];
}

export interface WorkQueueUmbrellaView {
  readonly projectId: string;
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly children: readonly string[];
}

export interface WorkQueueConfirmResult {
  readonly queue: WorkQueueView;
  readonly umbrellas: readonly WorkQueueUmbrellaView[];
  /** Codes approved by this confirm, as the signed-in person. */
  readonly approved: readonly string[];
  readonly plan: WorkQueuePlanView;
}

export interface WorkQueueRunOverride {
  readonly code: string;
  readonly level?: string | undefined;
  readonly effort?: string | undefined;
  readonly selection?: T3ModelSelection | undefined;
}

export interface PlanWorkQueueInput {
  readonly prompt: string;
  /** Explicit ticket codes; when given the prompt is not parsed and no parse model is called. */
  readonly items?: readonly string[] | undefined;
  /** Whether to route unprofiled tasks through the AI router and save `router` profiles (default true). */
  readonly route?: boolean | undefined;
  readonly actor: WorkQueueActor;
  readonly cache?: Cache | undefined;
  readonly signal?: AbortSignal | undefined;
}

export interface ConfirmWorkQueueInput {
  readonly prompt: string;
  readonly items: readonly string[];
  readonly approvals: readonly string[];
  readonly overrides: readonly WorkQueueRunOverride[];
  readonly actor: WorkQueueActor;
  /** Runs after each task this confirm approved (e.g. to settle linked feedback entries). */
  readonly onTaskApproved?: ((taskId: string) => Promise<void>) | undefined;
}

/** Thrown by confirm when the server-side plan has no task that can be queued. */
export class WorkQueueNothingToQueueError extends Error {
  readonly plan: WorkQueuePlanView;

  constructor(plan: WorkQueuePlanView) {
    super("No listed task can be queued: every task is already queued, running, finished, held or unknown.");
    this.name = "WorkQueueNothingToQueueError";
    this.plan = plan;
  }
}
