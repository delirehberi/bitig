/** Umbrella Children API Contracts (#BIT-191). */
import { z } from "zod";
import {
  MAX_PARALLEL_CHILDREN_MAX,
  type AgentRunChildState,
  type ParallelSkipReason,
  type RunSelectionSource,
} from "../run-profile";
import type { AgentRun, AgentRunState } from "../t3";
import type { TaskStatus } from "../types";
import type { UmbrellaProgressSummary } from "./progress";

interface UmbrellaChildWaitingReason {
  readonly reason: ParallelSkipReason;
  readonly detail: string;
  readonly blockingTaskId?: string | undefined;
  readonly blockingTaskCode?: string | undefined;
  readonly overlappingPath?: string | undefined;
}

export interface UmbrellaChildItem {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly taskStatus: TaskStatus;
  readonly pendingApproval?: boolean | undefined;
  readonly needsHuman?: string | undefined;
  readonly childState?: AgentRunChildState | undefined;
  readonly runState?: AgentRunState | undefined;
  readonly isRunning: boolean;
  readonly threadId?: string | undefined;
  readonly link?: string | undefined;
  readonly levelKey?: string | undefined;
  readonly levelLabel?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  /** Model of the child's last run when it has one; otherwise the model the profile resolves to. */
  readonly model?: string | undefined;
  /** Level and model the child's run profile resolves to for its next run. Set only when the child has a run. */
  readonly nextRunLevelLabel?: string | undefined;
  readonly nextRunModel?: string | undefined;
  readonly effort?: string | undefined;
  readonly profileSource?: RunSelectionSource | undefined;
  readonly touches?: readonly string[] | undefined;
  readonly parallelSafe?: boolean | undefined;
  readonly branch?: string | undefined;
  readonly headSha?: string | undefined;
  readonly diffStat?: NonNullable<AgentRun["diffStat"]> | undefined;
  readonly pullRequestUrls?: readonly string[] | undefined;
  readonly merged: boolean;
  readonly mergedAt?: string | undefined;
  readonly mergedSha?: string | undefined;
  readonly waitingReason?: UmbrellaChildWaitingReason | undefined;
  readonly inReadyBatch: boolean;
}

export interface UmbrellaReadyBatchItem {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly levelKey?: string | undefined;
  readonly levelLabel?: string | undefined;
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly effort?: string | undefined;
  readonly touches?: readonly string[] | undefined;
}

export interface UmbrellaLaunchReadiness {
  readonly ready: boolean;
  readonly reason?: string | undefined;
}

export interface UmbrellaChildrenStatusResponse {
  readonly parentTaskId: string;
  readonly children: UmbrellaChildItem[];
  readonly progress: UmbrellaProgressSummary;
  readonly readyBatch: UmbrellaReadyBatchItem[];
  readonly maxParallelChildren: number;
  readonly launchReadiness: UmbrellaLaunchReadiness;
}

export const StartUmbrellaReadyChildrenInputSchema = z.strictObject({
  max: z.number().int().min(1).max(MAX_PARALLEL_CHILDREN_MAX).exactOptional(),
});

export type StartUmbrellaReadyChildrenInput = z.input<typeof StartUmbrellaReadyChildrenInputSchema>;

export interface StopUmbrellaChildrenResponse {
  readonly stoppedTaskIds: string[];
}
