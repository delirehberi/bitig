import type {
  HierarchyMode,
  RunSelectionSource,
  T3ModelSelection,
  T3ModelSelectionOption,
  T3RuntimeMode,
  T3WorkspaceStrategy,
} from "@bitig/core";

export interface QueuedLaunchPayload {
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
  providerInstanceId?: string | undefined;
  model?: string | undefined;
  options?: readonly T3ModelSelectionOption[] | undefined;
  modelSource?: RunSelectionSource | undefined;
  levelKey?: string | undefined;
  skippedReason?: string | undefined;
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
