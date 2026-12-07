import type { ParallelSkipReason, TaskRunProfile } from "../run-profile";
import type { WorkQueueItem } from "../work-queue-parse";

export interface WorkQueuePlanTask {
  readonly id: string;
  readonly code: string;
  readonly projectId: string;
  readonly status: "todo" | "in_progress" | "done" | "archived";
  readonly parentId?: string | undefined;
  readonly hasChildren?: boolean | undefined;
  readonly dependsOn?: readonly string[] | undefined;
  readonly blockedBy?: readonly string[] | undefined;
  readonly pendingApproval?: boolean | undefined;
  readonly needsHuman?: string | undefined;
  readonly order?: number | undefined;
  readonly profile?: Pick<TaskRunProfile, "touches" | "parallelSafe"> | null | undefined;
}

export interface WorkQueuePlanProject {
  readonly id: string;
  readonly key: string;
  readonly connected: boolean;
  readonly serialPaths?: readonly string[] | undefined;
  readonly maxParallelChildren?: number | undefined;
}

export interface WorkQueuePlanInput {
  readonly items: readonly WorkQueueItem[];
  readonly tasks: readonly WorkQueuePlanTask[];
  readonly projects: readonly WorkQueuePlanProject[];
  readonly activeTaskIds?: readonly string[] | undefined;
  readonly queuedTaskIds?: readonly string[] | undefined;
}

export type WorkQueueClassification =
  | "ready"
  | "needs_approval"
  | "after_queued_task"
  | "waits_on_unqueued_task"
  | "already_running"
  | "already_queued"
  | "done"
  | "not_found"
  | "project_not_connected"
  | "needs_person"
  | "unlisted_parent"
  | "folded"
  | "dependency_cycle";

export interface WorkQueuePlanItem {
  readonly item: WorkQueueItem;
  readonly code: string;
  readonly classification: WorkQueueClassification;
  readonly task?: WorkQueuePlanTask | undefined;
  readonly isUmbrella?: boolean | undefined;
  readonly related?: readonly string[] | undefined;
}

export interface WorkQueueWaveSkip {
  readonly code: string;
  readonly reason: ParallelSkipReason | "dependency";
  readonly message: string;
}

export interface WorkQueueWave {
  readonly number: number;
  readonly tasks: readonly WorkQueuePlanTask[];
  readonly skipped: readonly WorkQueueWaveSkip[];
}

export interface WorkQueueLane {
  readonly project: WorkQueuePlanProject;
  readonly needsQueueUmbrella: boolean;
  readonly items: readonly WorkQueuePlanItem[];
  readonly waves: readonly WorkQueueWave[];
}

export interface WorkQueuePlan {
  readonly items: readonly WorkQueuePlanItem[];
  readonly lanes: readonly WorkQueueLane[];
}
