import type {
  HierarchyMode,
  T3ModelSelection,
  T3ModelSelectionOption,
  T3RuntimeMode,
  T3WorkspaceStrategy,
} from "@bitig/core";
import type { RunRoleFields } from "./run-role";
import type { LaunchSelection } from "./run-selection";

/** The thread ID a run holds until its queued launch is delivered. */
const QUEUED_THREAD_PREFIX = "queued:";

export function queuedThreadId(requestId: string): string {
  return `${QUEUED_THREAD_PREFIX}${requestId}`;
}

export function isQueuedThreadId(threadId: string): boolean {
  return threadId.startsWith(QUEUED_THREAD_PREFIX);
}

export interface QueuedLaunchPayload extends LaunchSelection, RunRoleFields {
  hostId?: string | undefined;
  t3ProjectId: string;
  title: string;
  prompt: string;
  clientRequestId: string;
  workspaceStrategy: T3WorkspaceStrategy;
  baseRef?: string | undefined;
  branch?: string | undefined;
  startFromOrigin?: boolean | undefined;
  explicitProviderInstanceId?: string | undefined;
  explicitModel?: string | undefined;
  explicitOptions?: readonly T3ModelSelectionOption[] | undefined;
  explicitLevel?: string | undefined;
  runtimeMode?: T3RuntimeMode | undefined;
  settleThreadId?: string | undefined;
  parentTaskId?: string | undefined;
  hierarchyMode?: HierarchyMode | undefined;
  childLabel?: string | undefined;
  childTitle?: string | undefined;
  actor: string;
}

export interface QueuedMessagePayload {
  hostId?: string | undefined;
  prompt: string;
  clientRequestId: string;
  modelSelection?: T3ModelSelection | undefined;
  actor?: string | undefined;
  taskLabel?: string | undefined;
}
