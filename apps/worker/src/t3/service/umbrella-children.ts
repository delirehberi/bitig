import {
  buildMentionIndex,
  buildUmbrellaIndex,
  compareTasks,
  DEFAULT_MAX_PARALLEL_CHILDREN,
  isActiveAgentRunState,
  isTaskBlocked,
  NotFoundError,
  type ParallelBatchCandidate,
  pickParallelBatch,
  type Project,
  resolveRunSelection,
  resolveTaskRef,
  type T3ModelSelectionOption,
  type Task,
  taskCode,
  type UmbrellaChildItem,
  type UmbrellaChildrenStatusResponse,
  type UmbrellaLaunchReadiness,
  type UmbrellaReadyBatchItem,
} from "@bitig/core";
import { ENDED_CHILD_RUN_STATES, FINISHED_TASK_STATUSES } from "./child-state";
import type { T3ServiceDeps } from "./deps";
import { resolveEffectiveHierarchyMode } from "./hierarchy";
import type { SkippedReadyChildSummary } from "./start-children";
import { getUmbrellaParentGitReadinessIssue, labelTask, listActiveRunningChildren } from "./umbrella-parent";

function extractEffortFromOptions(
  options: readonly T3ModelSelectionOption[] | undefined,
): string | undefined {
  if (!options) return undefined;
  const opt = options.find(
    (item) => item.id === "effort" || item.id === "reasoningEffort" || item.id === "thinkingEffort",
  );
  return typeof opt?.value === "string" ? opt.value : undefined;
}

interface EvaluatedUmbrellaChildren {
  readonly parentTask: Task;
  readonly projectById: ReadonlyMap<string, Project>;
  readonly picked: readonly ParallelBatchCandidate[];
  readonly skipped: SkippedReadyChildSummary[];
  readonly status: UmbrellaChildrenStatusResponse;
}

export async function evaluateUmbrellaChildren(
  deps: T3ServiceDeps,
  parentTaskRef: string,
  options?: { max?: number | undefined; hostId?: string | undefined },
): Promise<EvaluatedUmbrellaChildren> {
  const now = deps.now ? deps.now() : Date.now();
  const parentTaskId = await resolveTaskRef(deps.storage, parentTaskRef);
  const parentTask = await deps.storage.getTask(parentTaskId);
  if (!parentTask) {
    throw new NotFoundError("task", parentTaskId);
  }
  const [parentLabel, parentRun, mapping, activeRunning] = await Promise.all([
    labelTask(deps.storage, parentTask),
    deps.store.getAgentRunByTaskId(parentTask.id),
    deps.store.getProjectMapping(parentTask.projectId),
    listActiveRunningChildren(deps, parentTask.id, now),
  ]);

  let launchReadiness: UmbrellaLaunchReadiness;
  if (FINISHED_TASK_STATUSES.has(parentTask.status)) {
    launchReadiness = {
      ready: false,
      reason: `Umbrella task ${parentLabel} is already ${parentTask.status} and cannot launch child sessions.`,
    };
  } else if (!parentRun) {
    launchReadiness = {
      ready: false,
      reason: `Umbrella task ${parentLabel} has no T3 session.`,
    };
  } else if (ENDED_CHILD_RUN_STATES.has(parentRun.state)) {
    launchReadiness = {
      ready: false,
      reason: `Umbrella task ${parentLabel}'s T3 session is ${parentRun.state}; only an active umbrella session can start child tasks.`,
    };
  } else {
    const gitIssue = getUmbrellaParentGitReadinessIssue(parentRun, parentLabel);
    launchReadiness = gitIssue ? { ready: false, reason: gitIssue } : { ready: true };
  }

  const targetHostId = options?.hostId ?? parentRun?.hostId ?? mapping?.hostId;
  const [
    allTasks,
    allProjects,
    parentComments,
    projectSettings,
    childRows,
    parentRowsForSelf,
    allRuns,
    allRunChildren,
    allProfiles,
    levels,
  ] = await Promise.all([
    deps.storage.getTasks(),
    deps.storage.getProjects(),
    deps.storage.getComments(parentTask.id),
    deps.store.getProjectRunSettings(parentTask.projectId),
    deps.store.listAgentRunChildren(parentTask.id),
    deps.store.listAgentRunParentsForChild(parentTask.id),
    deps.store.listAgentRuns(),
    deps.store.listAllAgentRunChildren(),
    deps.store.listTaskRunProfiles(),
    deps.store.listRunLevels({ ...(targetHostId ? { hostId: targetHostId } : {}), now }),
  ]);

  const projectById = new Map(allProjects.map((p) => [p.id, p]));
  const taskById = new Map(allTasks.map((t) => [t.id, t]));
  const childRowById = new Map(childRows.map((row) => [row.childTaskId, row]));
  const runByTaskId = new Map(allRuns.map((r) => [r.taskId, r]));
  const profileByTaskId = new Map(allProfiles.map((p) => [p.taskId, p]));
  const levelsByKey = new Map(levels.map((l) => [l.key, l]));

  const effectiveMode = resolveEffectiveHierarchyMode(deps, parentRun);
  let allChildTasks: Task[];

  if (effectiveMode === "explicit") {
    allChildTasks = allTasks
      .filter(
        (t) =>
          t.id !== parentTask.id &&
          t.parentId === parentTask.id &&
          t.projectId === parentTask.projectId,
      )
      .sort(compareTasks);
  } else {
    const umbrellaIndex = buildUmbrellaIndex({
      tasks: allTasks,
      projects: allProjects,
      runs: allRuns,
      runChildren: allRunChildren,
      mode: "legacy",
    });

    const parentsOfSelf = new Set<string>(parentRowsForSelf.map((row) => row.parentTaskId));
    if (parentRun?.parentTaskId) {
      parentsOfSelf.add(parentRun.parentTaskId);
    }
    const siblingsUnderSharedParent = new Set<string>();
    for (const candidateParent of allTasks) {
      if (candidateParent.id === parentTask.id) continue;
      const candidateChildren = umbrellaIndex.childrenFor(candidateParent.id);
      if (candidateChildren.some((c) => c.id === parentTask.id)) {
        parentsOfSelf.add(candidateParent.id);
        for (const sibling of candidateChildren) {
          if (sibling.id !== parentTask.id) {
            siblingsUnderSharedParent.add(sibling.id);
          }
        }
      }
    }
    const ownDependencies = new Set(parentTask.dependsOn ?? []);

    const mentionIndex = buildMentionIndex(allTasks, allProjects);
    const mentionedIds = new Set(
      mentionIndex
        .linksFor(parentTask, parentComments)
        .mentions.map((m) => m.id)
        .filter(
          (id) =>
            !ownDependencies.has(id) &&
            !parentsOfSelf.has(id) &&
            !siblingsUnderSharedParent.has(id),
        ),
    );

    // All child tasks under this umbrella (finished, active, or waiting), sorted in task order.
    allChildTasks = allTasks
      .filter((t) => {
        if (t.id === parentTask.id) return false;
        if (childRowById.has(t.id) || runByTaskId.get(t.id)?.parentTaskId === parentTask.id) {
          return true;
        }
        if (parentsOfSelf.has(t.id) || siblingsUnderSharedParent.has(t.id)) return false;
        if (mentionedIds.has(t.id)) return true;
        if ((t.dependsOn ?? []).includes(parentTask.id)) {
          const candidateRunParent = runByTaskId.get(t.id)?.parentTaskId;
          if (candidateRunParent && candidateRunParent !== parentTask.id && parentsOfSelf.has(candidateRunParent)) {
            return false;
          }
          return true;
        }
        return false;
      })
      .sort(compareTasks);
  }

  const openChildTasks = allChildTasks.filter((t) => !FINISHED_TASK_STATUSES.has(t.status));
  const runningSet = new Set(activeRunning.map((r) => r.id));
  const candidateTasks = openChildTasks.filter((t) => !runningSet.has(t.id));

  const codeOrTitle = (
    idOrCode: string,
  ): { id?: string | undefined; code?: string | undefined; title: string; label: string } => {
    const direct = taskById.get(idOrCode);
    if (direct) {
      const code = taskCode(direct, projectById.get(direct.projectId));
      return { id: direct.id, ...(code ? { code } : {}), title: direct.title, label: code ?? `"${direct.title}"` };
    }
    for (const t of allTasks) {
      const code = taskCode(t, projectById.get(t.projectId));
      if (code === idOrCode) {
        return { id: t.id, code, title: t.title, label: code };
      }
    }
    return { title: idOrCode, label: idOrCode };
  };

  const candidates: ParallelBatchCandidate[] = [];
  const alreadyActiveSkips: SkippedReadyChildSummary[] = [];

  for (const candidateTask of candidateTasks) {
    const code = taskCode(candidateTask, projectById.get(candidateTask.projectId));
    const existingChildRun = runByTaskId.get(candidateTask.id);
    if (existingChildRun && isActiveAgentRunState(existingChildRun.state)) {
      alreadyActiveSkips.push({
        taskId: candidateTask.id,
        ...(code ? { code } : {}),
        title: candidateTask.title,
        reason: "already_running",
        detail: `${code ?? candidateTask.title} already has an active T3 session (${existingChildRun.state}).`,
      });
      continue;
    }

    const blockedBy: string[] = [];
    for (const depId of candidateTask.dependsOn ?? []) {
      if (effectiveMode === "legacy" && depId === parentTask.id) continue;
      const depTask = taskById.get(depId);
      if (depTask && !FINISHED_TASK_STATUSES.has(depTask.status)) {
        const depCode = taskCode(depTask, projectById.get(depTask.projectId));
        blockedBy.push(depCode ?? depId);
      }
    }

    candidates.push({
      id: candidateTask.id,
      ...(code ? { code } : {}),
      pendingApproval: Boolean(candidateTask.pendingApproval),
      blockedBy,
      profile: profileByTaskId.get(candidateTask.id),
    });
  }

  const projectCap = projectSettings?.maxParallelChildren ?? DEFAULT_MAX_PARALLEL_CHILDREN;
  const requestedMax =
    typeof options?.max === "number" && Number.isFinite(options.max) && options.max >= 1
      ? Math.floor(options.max)
      : undefined;
  const effectiveCap =
    requestedMax !== undefined ? Math.min(projectCap, activeRunning.length + requestedMax) : projectCap;

  const batchSelection = pickParallelBatch(candidates, {
    running: activeRunning,
    cap: effectiveCap,
    serialPaths: projectSettings?.serialPaths ?? [],
  });

  const skipped: SkippedReadyChildSummary[] = [
    ...alreadyActiveSkips,
    ...batchSelection.skipped.map((skip) => {
      const self = codeOrTitle(skip.taskId);
      const blocker = skip.blockingTask ? codeOrTitle(skip.blockingTask) : undefined;
      return {
        taskId: skip.taskId,
        ...(skip.code ? { code: skip.code } : self.code ? { code: self.code } : {}),
        title: self.title,
        reason: skip.reason,
        detail: skip.message,
        ...(blocker?.id ? { blockingTaskId: blocker.id } : {}),
        ...(blocker?.code
          ? { blockingTaskCode: blocker.code }
          : skip.blockingTask
            ? { blockingTaskCode: skip.blockingTask }
            : {}),
        ...(skip.blockingPath ? { overlappingPath: skip.blockingPath } : {}),
      };
    }),
  ];

  const pickedSet = new Set(batchSelection.picked.map((p) => p.id));
  const skippedByTaskId = new Map(skipped.map((s) => [s.taskId, s]));

  let runningCount = 0;
  let mergedCount = 0;
  let doneCount = 0;
  let needsHumanCount = 0;
  let blockedCount = 0;
  let pendingApprovalCount = 0;
  let inProgressCount = 0;
  const children: UmbrellaChildItem[] = [];
  const readyBatchByTaskId = new Map<string, UmbrellaReadyBatchItem>();

  for (const childTask of allChildTasks) {
    const code = taskCode(childTask, projectById.get(childTask.projectId));
    const childRow = childRowById.get(childTask.id);
    const childRun = runByTaskId.get(childTask.id);
    const profile = profileByTaskId.get(childTask.id);
    const resolved = resolveRunSelection({
      profile,
      projectDefaultLevel: projectSettings?.defaultRunLevel,
      levels,
    });

    const levelKey = childRun?.levelKey ?? resolved.levelKey ?? profile?.level;
    const levelLabel = levelKey ? (levelsByKey.get(levelKey)?.label ?? levelKey) : undefined;
    const nextRunLevelLabel = resolved.levelKey
      ? (levelsByKey.get(resolved.levelKey)?.label ?? resolved.levelKey)
      : undefined;
    const providerInstanceId = childRun?.providerInstanceId ?? resolved.selection?.providerInstanceId;
    const model = childRun?.model ?? resolved.selection?.model;
    const effort =
      extractEffortFromOptions(childRun?.modelOptions) ??
      extractEffortFromOptions(resolved.selection?.options) ??
      profile?.effort;
    const profileSource = childRun?.modelSource ?? resolved.source;

    const branch = childRow?.branch ?? childRun?.branch ?? undefined;
    const headSha = childRow?.headSha ?? childRun?.headSha ?? undefined;
    const diffStat = childRun?.diffStat ?? undefined;
    const merged = Boolean(childRow?.mergedAt ?? childRow?.mergedSha);
    const finishedTask = FINISHED_TASK_STATUSES.has(childTask.status);
    const isRunning =
      !finishedTask &&
      (runningSet.has(childTask.id) || Boolean(childRun && isActiveAgentRunState(childRun.state)));
    const isDone = finishedTask || childRow?.state === "done" || merged;

    if (isRunning) runningCount += 1;
    if (merged) mergedCount += 1;
    if (isDone) doneCount += 1;
    if (!finishedTask && childTask.needsHuman !== undefined) needsHumanCount += 1;
    if (!finishedTask && isTaskBlocked(childTask, taskById)) blockedCount += 1;
    if (!finishedTask && childTask.pendingApproval === true) pendingApprovalCount += 1;
    if (childTask.status === "in_progress") inProgressCount += 1;

    const inReadyBatch = pickedSet.has(childTask.id);
    const skipItem = skippedByTaskId.get(childTask.id);
    const waitingReason =
      !finishedTask && !isRunning && skipItem && skipItem.reason !== "already_running"
        ? {
            reason: skipItem.reason,
            detail: skipItem.detail,
            ...(skipItem.blockingTaskId ? { blockingTaskId: skipItem.blockingTaskId } : {}),
            ...(skipItem.blockingTaskCode ? { blockingTaskCode: skipItem.blockingTaskCode } : {}),
            ...(skipItem.overlappingPath ? { overlappingPath: skipItem.overlappingPath } : {}),
          }
        : undefined;

    children.push({
      taskId: childTask.id,
      ...(code ? { code } : {}),
      title: childTask.title,
      taskStatus: childTask.status,
      ...(childTask.pendingApproval !== undefined ? { pendingApproval: childTask.pendingApproval } : {}),
      ...(childTask.needsHuman !== undefined ? { needsHuman: childTask.needsHuman } : {}),
      ...(childRow?.state !== undefined ? { childState: childRow.state } : {}),
      ...(childRun?.state !== undefined ? { runState: childRun.state } : {}),
      isRunning,
      ...(childRun?.threadId !== undefined ? { threadId: childRun.threadId } : {}),
      ...(childRun?.link !== undefined ? { link: childRun.link } : {}),
      ...(levelKey !== undefined ? { levelKey } : {}),
      ...(levelLabel !== undefined ? { levelLabel } : {}),
      ...(providerInstanceId !== undefined ? { providerInstanceId } : {}),
      ...(model !== undefined ? { model } : {}),
      ...(childRun && nextRunLevelLabel ? { nextRunLevelLabel } : {}),
      ...(childRun && resolved.selection?.model ? { nextRunModel: resolved.selection.model } : {}),
      ...(effort !== undefined ? { effort } : {}),
      profileSource,
      ...(profile?.touches !== undefined ? { touches: profile.touches } : {}),
      ...(profile?.parallelSafe !== undefined ? { parallelSafe: profile.parallelSafe } : {}),
      ...(branch !== undefined ? { branch } : {}),
      ...(headSha !== undefined ? { headSha } : {}),
      ...(diffStat !== undefined ? { diffStat } : {}),
      ...(childRun?.pullRequestUrls !== undefined ? { pullRequestUrls: childRun.pullRequestUrls } : {}),
      merged,
      ...(childRow?.mergedAt !== undefined ? { mergedAt: childRow.mergedAt } : {}),
      ...(childRow?.mergedSha !== undefined ? { mergedSha: childRow.mergedSha } : {}),
      ...(waitingReason !== undefined ? { waitingReason } : {}),
      inReadyBatch,
    });

    if (inReadyBatch) {
      readyBatchByTaskId.set(childTask.id, {
        taskId: childTask.id,
        ...(code ? { code } : {}),
        title: childTask.title,
        ...(levelKey !== undefined ? { levelKey } : {}),
        ...(levelLabel !== undefined ? { levelLabel } : {}),
        ...(providerInstanceId !== undefined ? { providerInstanceId } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(effort !== undefined ? { effort } : {}),
        ...(profile?.touches !== undefined ? { touches: profile.touches } : {}),
      });
    }
  }

  const readyBatch = batchSelection.picked
    .map((p) => readyBatchByTaskId.get(p.id))
    .filter((item): item is UmbrellaReadyBatchItem => item !== undefined);

  return {
    parentTask,
    projectById,
    picked: batchSelection.picked,
    skipped,
    status: {
      parentTaskId: parentTask.id,
      children,
      progress: {
        total: children.length,
        running: runningCount,
        merged: mergedCount,
        done: doneCount,
        needsHuman: needsHumanCount,
        blocked: blockedCount,
        pendingApproval: pendingApprovalCount,
        inProgress: inProgressCount,
      },
      readyBatch,
      maxParallelChildren: projectCap,
      launchReadiness,
    },
  };
}

/**
 * Returns the live status of all child tasks under an umbrella task, including resolved tier/model,
 * git metadata, merge state, skip reasons for waiting children, and the ready batch that
 * `startReadyChildrenInT3` would pick next (#BIT-191).
 */
export async function getUmbrellaChildrenStatus(
  deps: T3ServiceDeps,
  parentTaskRef: string,
  options?: { max?: number | undefined; hostId?: string | undefined },
): Promise<UmbrellaChildrenStatusResponse> {
  const evaluated = await evaluateUmbrellaChildren(deps, parentTaskRef, options);
  return evaluated.status;
}
