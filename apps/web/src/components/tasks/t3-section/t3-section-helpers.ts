import { isActiveAgentRunState, taskCode } from "@bitig/core";
import type {
  AgentRun,
  Project,
  T3ContinueModelOption,
  Task,
} from "@bitig/core";
import { formatFailoverProviderName, formatLocalResetTime } from "../run-failover-labels";

const MODEL_KEY_SEPARATOR = "::";

/** The Start in T3 picker's first option: no one-run override, the resolved model (or T3's default) applies. */
export const USE_RESOLVED_MODEL = "";

export function selectionKey(selection: { readonly providerInstanceId: string; readonly model: string }): string {
  return `${selection.providerInstanceId}${MODEL_KEY_SEPARATOR}${selection.model}`;
}

export function defaultContinueKey(options: readonly T3ContinueModelOption[], currentKey: string): string {
  if (currentKey && options.some((option) => selectionKey(option) === currentKey)) {
    return currentKey;
  }
  const preferred = options.find((option) => option.available) ?? options[0];
  return preferred ? selectionKey(preferred) : "";
}

export function parseSelectedModelKey(selectedModelKey: string): {
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
} {
  if (selectedModelKey === USE_RESOLVED_MODEL) return {};
  const [prov, mod] = selectedModelKey.split(MODEL_KEY_SEPARATOR);
  if (prov && mod) return { providerInstanceId: prov, model: mod };
  return { model: selectedModelKey };
}

export interface WaitingChildDetails {
  readonly taskId: string;
  readonly code?: string | undefined;
  readonly title?: string | undefined;
}

export function resolveWaitingChildDetails(
  waitingForTaskId: string,
  childTask: Task | null,
  project: Project | undefined,
  projects: readonly Project[] | undefined,
): WaitingChildDetails {
  if (!childTask) return { taskId: waitingForTaskId };
  const childProject =
    childTask.projectId === project?.id
      ? project
      : projects?.find((p) => p.id === childTask.projectId);
  const code = taskCode(childTask, childProject);
  return {
    taskId: waitingForTaskId,
    ...(code ? { code } : {}),
    ...(childTask.title ? { title: childTask.title } : {}),
  };
}

export function findActiveRootRun(
  runs: readonly AgentRun[],
  taskId: string,
  t3ProjectId: string | undefined,
): AgentRun | null {
  return (
    runs.find(
      (r) =>
        r.taskId !== taskId &&
        r.t3ProjectId === t3ProjectId &&
        r.workspaceStrategy === "root" &&
        isActiveAgentRunState(r.state),
    ) ?? null
  );
}

export function computeLaunchGateReason(params: {
  readonly isAwaitingApproval: boolean;
  readonly hasUnfinishedDependencies: boolean;
  readonly isDone: boolean;
  readonly isConnected: boolean;
  readonly isMapped: boolean;
  readonly projectLabel: string;
}): string | null {
  if (params.isAwaitingApproval) return "Approve this task before starting it in T3.";
  if (params.hasUnfinishedDependencies && !params.isDone) {
    return "Finish blocking dependencies before starting this task in T3.";
  }
  if (!params.isConnected) return "Connect a T3 Code host in Settings to launch threads.";
  if (!params.isMapped) return `Map project "${params.projectLabel}" to a T3 project in Settings first.`;
  return null;
}

export function formatContinueOptionLabel(option: T3ContinueModelOption): string {
  const providerName = formatFailoverProviderName(option.providerInstanceId, option.model);
  if (option.available) {
    return `${providerName}: ${option.model} · ${option.levelLabel}`;
  }
  const unavailableLabel = option.unavailableStatus === "degraded" ? "degraded" : "limited";
  const unavailableHint = option.unavailableUntil
    ? ` (${unavailableLabel} until ${formatLocalResetTime(option.unavailableUntil)})`
    : ` (${unavailableLabel})`;
  return `${providerName}: ${option.model} · ${option.levelLabel}${unavailableHint}`;
}
