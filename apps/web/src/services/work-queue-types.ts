import type {
  RunProfileSource,
  T3ModelSelection,
  WorkQueue,
  WorkQueueClassification,
  WorkQueueEntry,
  WorkQueueUnknownKey,
  WorkQueueWaveSkip,
} from "@bitig/core";

/** How the model fallback of the prompt parser ended. */
export type WorkQueueFallbackStatus = "not_needed" | "applied" | "router_unavailable" | "failed";

export interface WorkQueueRunChoice {
  readonly level: string | null;
  readonly providerInstanceId: string | null;
  readonly model: string | null;
  readonly effort: string | null;
  /** Who chose the level: a stored profile's source, or `default` when no profile decided it. */
  readonly source: RunProfileSource | "default";
  /** Set when the level is a fallback rather than a profile or router choice. */
  readonly note?: string | undefined;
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

export interface WorkQueuePlanWave {
  readonly number: number;
  readonly codes: readonly string[];
  readonly skipped: readonly WorkQueueWaveSkip[];
}

export interface WorkQueuePlanLane {
  readonly projectId: string;
  readonly projectKey: string;
  readonly projectName: string;
  readonly needsQueueUmbrella: boolean;
  readonly codes: readonly string[];
  readonly waves: readonly WorkQueuePlanWave[];
}

export interface WorkQueueParseView {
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
  readonly lanes: readonly WorkQueuePlanLane[];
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

/** A person's level, model or effort choice for one task; saved as a `manual` run profile on confirm. */
export interface WorkQueueRunOverride {
  readonly code: string;
  readonly level?: string;
  readonly effort?: string;
  readonly selection?: T3ModelSelection;
}

export interface PlanWorkQueueInput {
  readonly prompt: string;
  /** Edited code list from the preview; when present the prompt is not parsed again. */
  readonly items?: readonly string[] | undefined;
}

export interface ConfirmWorkQueueInput {
  readonly prompt: string;
  readonly items: readonly string[];
  /** Codes of pending tasks the person ticked "Approve" for. */
  readonly approvals: readonly string[];
  readonly overrides: readonly WorkQueueRunOverride[];
}
