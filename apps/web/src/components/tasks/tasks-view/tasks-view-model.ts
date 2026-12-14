import { useMemo } from "react";
import type { TaskFeedbackClient } from "@bitig/api-client";
import {
  DEFAULT_HIERARCHY_MODE,
  buildMentionIndex,
  buildUmbrellaIndex,
  type AgentRun,
  type AgentRunChild,
  type CreateTaskInput,
  type HierarchyMode,
  type Project,
  type StorageProvider,
  type T3ProjectActiveSession,
  type Task,
  type TaskPriority,
  type UpdateTaskInput,
} from "@bitig/core";
import type { StatusChangeChoice } from "../../../hooks/useTasks";
import { buildBlockersResolver } from "../../../domain/task-mentions";
import { useWorkStallsContext } from "../../../domain/work-stalls-context";
import { computeTaskFilterCounts, filterAndSortTasks } from "./subtasks-storage";

export interface TasksViewProps {
  readonly tasks: Task[];
  readonly projects: Project[];
  readonly agentRuns?: readonly AgentRun[] | undefined;
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  readonly umbrellaChildren?: readonly AgentRunChild[] | undefined;
  readonly hierarchyMode?: HierarchyMode | undefined;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly selectedProjectId?: string | undefined;
  readonly onSelectProject: (id: string | undefined) => void;
  readonly needsHumanOnly?: boolean;
  readonly onNeedsHumanOnlyChange?: (only: boolean) => void;
  readonly awaitingApprovalOnly?: boolean;
  readonly onAwaitingApprovalOnlyChange?: (only: boolean) => void;
  readonly blockedOnly?: boolean;
  readonly onBlockedOnlyChange?: (only: boolean) => void;
  readonly stalledOnly?: boolean;
  readonly onStalledOnlyChange?: (only: boolean) => void;
  readonly viewTaskRef?: string | undefined;
  readonly onViewTaskChange: (ref: string | undefined) => void;
  readonly onSaveTask: (input: CreateTaskInput) => Promise<Task>;
  readonly onUpdateTask: (id: string, patch: UpdateTaskInput, choice?: StatusChangeChoice) => Promise<Task>;
  readonly onCompleteTask: (id: string, choice?: StatusChangeChoice) => Promise<Task>;
  readonly onDeleteTask: (id: string) => Promise<void>;
  readonly searchQuery: string;
  readonly storage?: StorageProvider | undefined;
  readonly feedbackApi?: TaskFeedbackClient | undefined;
}

export function useTasksViewIndexes(props: TasksViewProps) {
  const { tasks, projects, agentRuns, umbrellaChildren, hierarchyMode } = props;
  const { stalledTaskIds } = useWorkStallsContext();
  const mentionIndex = useMemo(() => buildMentionIndex(tasks, projects), [tasks, projects]);
  const tasksById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const effectiveHierarchyMode = hierarchyMode ?? DEFAULT_HIERARCHY_MODE;
  const umbrellaIndex = useMemo(
    () =>
      buildUmbrellaIndex({
        tasks,
        projects,
        runs: agentRuns,
        runChildren: umbrellaChildren,
        mode: effectiveHierarchyMode,
      }),
    [tasks, projects, agentRuns, umbrellaChildren, effectiveHierarchyMode],
  );
  const blockersOf = useMemo(() => buildBlockersResolver(projects, tasks), [projects, tasks]);
  return { mentionIndex, tasksById, effectiveHierarchyMode, umbrellaIndex, blockersOf, stalledTaskIds };
}

interface TaskViewFilters {
  readonly showSubtasks: boolean;
  readonly needsHumanOnly: boolean;
  readonly awaitingApprovalOnly: boolean;
  readonly feedbackOnly: boolean;
  readonly blockedOnly: boolean;
  readonly stalledOnly: boolean;
  readonly priorityFilter: TaskPriority | "";
}

export function deriveFilteredView(
  props: TasksViewProps,
  idx: ReturnType<typeof useTasksViewIndexes>,
  filters: TaskViewFilters,
) {
  const isBlocked = (t: Task) => t.status !== "done" && t.status !== "archived" && idx.blockersOf(t).length > 0;
  const isStalled = (t: Task) => idx.stalledTaskIds.has(t.id);
  const counts = computeTaskFilterCounts(props.tasks, props.selectedProjectId, isBlocked, isStalled);
  const filteredTasks = filterAndSortTasks({
    tasks: props.tasks,
    tasksById: idx.tasksById,
    selectedProjectId: props.selectedProjectId,
    effectiveHierarchyMode: idx.effectiveHierarchyMode,
    ...filters,
    searchQuery: props.searchQuery,
    isBlocked,
    isStalled,
  });
  return { counts, filteredTasks };
}
