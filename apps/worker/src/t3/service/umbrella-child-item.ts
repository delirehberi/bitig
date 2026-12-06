import {
  type AgentRun,
  type AgentRunChild,
  isActiveAgentRunState,
  resolveRunSelection,
  type T3ModelSelectionOption,
  type Task,
  type TaskRunProfile,
  type UmbrellaChildItem,
  type UmbrellaReadyBatchItem,
} from "@bitig/core";
import { omitFalsy, omitUndefined } from "../records";
import { isEffortOption } from "../router/efforts";
import { FINISHED_TASK_STATUSES } from "./child-state";
import type { SkippedReadyChildSummary } from "./start-children";
import { codeOf, type UmbrellaData } from "./umbrella-data";

function findEffort(options: readonly T3ModelSelectionOption[] | undefined): string | undefined {
  const value = options?.find(isEffortOption)?.value;
  return typeof value === "string" ? value : undefined;
}

/** The level and model the child's next session would start with. */
function planNextRun({ levels, settings, profileByTaskId }: UmbrellaData, task: Task) {
  const profile = profileByTaskId.get(task.id);
  const { levelKey, selection, source } = resolveRunSelection({
    profile,
    projectDefaultLevel: settings?.defaultRunLevel,
    levels,
  });
  return {
    levelKey,
    profileLevelKey: profile?.level,
    providerInstanceId: selection?.providerInstanceId,
    model: selection?.model,
    effort: findEffort(selection?.options) ?? profile?.effort,
    source,
  };
}

/** The level and model of the child's session, or the ones it would start with. */
function describeModel(data: UmbrellaData, task: Task) {
  const labelOf = (key: string | undefined) => data.levels.find((level) => level.key === key)?.label ?? key;
  const next = planNextRun(data, task);
  const storedRun = data.runByTaskId.get(task.id);
  const run: Partial<AgentRun> = storedRun ?? {};
  const levelKey = run.levelKey ?? next.levelKey ?? next.profileLevelKey;
  return {
    profileSource: run.modelSource ?? next.source,
    ...omitUndefined({
      levelKey,
      levelLabel: labelOf(levelKey),
      providerInstanceId: run.providerInstanceId ?? next.providerInstanceId,
      model: run.model ?? next.model,
      effort: findEffort(run.modelOptions) ?? next.effort,
    }),
    ...(storedRun && omitFalsy({ nextRunLevelLabel: labelOf(next.levelKey), nextRunModel: next.model })),
  };
}

/** What the child's session and its row under the umbrella recorded. */
function describeProgress(data: UmbrellaData, task: Task) {
  const row: Partial<AgentRunChild> = data.childRowByTaskId.get(task.id) ?? {};
  const run: Partial<AgentRun> = data.runByTaskId.get(task.id) ?? {};
  const { mergedAt, mergedSha } = row;
  const { threadId, link, pullRequestUrls } = run;
  return {
    merged: Boolean(mergedAt ?? mergedSha),
    ...omitUndefined({
      childState: row.state,
      runState: run.state,
      threadId,
      link,
      branch: row.branch ?? run.branch ?? undefined,
      headSha: row.headSha ?? run.headSha ?? undefined,
      diffStat: run.diffStat ?? undefined,
      pullRequestUrls,
      mergedAt,
      mergedSha,
    }),
  };
}

function isChildRunning({ running, runByTaskId }: UmbrellaData, task: Task): boolean {
  if (FINISHED_TASK_STATUSES.has(task.status)) return false;
  const run = runByTaskId.get(task.id);
  return running.some((child) => child.id === task.id) || (run !== undefined && isActiveAgentRunState(run.state));
}

function describeWaiting(skip: SkippedReadyChildSummary | undefined): UmbrellaChildItem["waitingReason"] {
  if (!skip) return undefined;
  const { reason, detail, blockingTaskId, blockingTaskCode, overlappingPath } = skip;
  if (reason === "already_running") return undefined;
  return { reason, detail, ...omitUndefined({ blockingTaskId, blockingTaskCode, overlappingPath }) };
}

export function buildChildItem(
  data: UmbrellaData,
  task: Task,
  batch: { readonly isPicked: boolean; readonly skip: SkippedReadyChildSummary | undefined },
): UmbrellaChildItem {
  const { pendingApproval, needsHuman } = task;
  const { touches, parallelSafe }: Partial<TaskRunProfile> = data.profileByTaskId.get(task.id) ?? {};
  const isRunning = isChildRunning(data, task);
  return {
    taskId: task.id,
    title: task.title,
    taskStatus: task.status,
    isRunning,
    inReadyBatch: batch.isPicked,
    ...describeModel(data, task),
    ...describeProgress(data, task),
    ...omitUndefined({
      code: codeOf(data, task),
      pendingApproval,
      needsHuman,
      touches,
      parallelSafe,
      waitingReason: isRunning ? undefined : describeWaiting(batch.skip),
    }),
  };
}

export function toReadyBatchItem(item: UmbrellaChildItem): UmbrellaReadyBatchItem {
  const { taskId, code, title, levelKey, levelLabel, providerInstanceId, model, effort, touches } = item;
  return {
    taskId,
    title,
    ...omitUndefined({ code, levelKey, levelLabel, providerInstanceId, model, effort, touches }),
  };
}
