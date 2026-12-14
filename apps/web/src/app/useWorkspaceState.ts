import {
  DEFAULT_HIERARCHY_MODE,
  blockedByFromError,
  buildMentionIndex,
  type MentionIndex,
  buildUmbrellaIndex,
  sortProjectsByActivity,
  type CreateTaskInput,
  type StorageMode,
  type StorageProvider,
  type Task,
  type TaskStatus,
  type UpdateTaskInput,
} from "@bitig/core";
import { useMemo, useState, type Dispatch, type SetStateAction } from "react";
import { useAuth } from "../auth/useAuth";
import type { BlockedStatusChange } from "../components/tasks/BlockedTaskDialog";
import { findTaskByRef } from "../domain/task-ref";
import { useAnalyticsProjectTrait } from "../hooks/useAnalytics";
import type { AddAttachmentFileInput } from "../hooks/useAttachments";
import { useNotificationDispatcher } from "../hooks/useBrowserNotifications";
import { useFeatureFlags } from "../hooks/useFeatureFlags";
import type { HealthState } from "../hooks/useHealth";
import { useProjects } from "../hooks/useProjects";
import { dispatchRealtimeEvent, useRealtime } from "../hooks/useRealtime";
import { useApiStorage, useStorage } from "../hooks/useStorage";
import { useT3Runs } from "../hooks/useT3Runs";
import { useTasks, type StatusChangeChoice } from "../hooks/useTasks";
import { useWebhooks } from "../hooks/useWebhooks";
import { useWorkStalls } from "../hooks/useWorkStalls";
import { hrefFor, navigate, useLocationHref } from "../routing/router";
import {
  createWorkspaceNavigation,
  deriveRouteFlags,
  readStoredRailCollapsed,
  writeStoredRailCollapsed,
  type WorkspaceRoute,
  type WorkspaceRouteFlags,
} from "./workspace-routing";

function shouldLoadT3Runs(mode: StorageMode, flags: WorkspaceRouteFlags): boolean {
  if (mode !== "cloudflare") return false;
  return (
    flags.activeTab === "tasks" ||
    flags.activeTab === "task" ||
    flags.activeTab === "project" ||
    flags.viewTaskRef !== undefined
  );
}

function useWorkspaceCollections(mode: StorageMode, health: HealthState, flags: WorkspaceRouteFlags) {
  const { realtimeSync, feedbackForms } = useFeatureFlags();
  useRealtime(realtimeSync && health.kind === "online");

  const storage = useStorage(mode);
  const apiStorage = useApiStorage();
  // Feedback task actions call the Cloudflare API directly; local mode has none (#BIT-181).
  const feedbackApi = mode === "cloudflare" ? apiStorage : undefined;

  const projectsState = useProjects(storage);
  useAnalyticsProjectTrait(!projectsState.isLoading && projectsState.projects.length > 0);
  const tasksState = useTasks(storage);
  const webhooksState = useWebhooks(storage);
  const t3State = useT3Runs({ enabled: shouldLoadT3Runs(mode, flags) });
  const stallsState = useWorkStalls({
    enabled: mode === "cloudflare",
    tasks: tasksState.tasks,
    projects: projectsState.projects,
  });

  const recentProjects = useMemo(
    () => sortProjectsByActivity(projectsState.projects, tasksState.tasks),
    [projectsState.projects, tasksState.tasks],
  );
  const activeProjects = useMemo(
    () => projectsState.projects.filter((project) => !project.archived),
    [projectsState.projects],
  );

  useNotificationDispatcher({
    projects: projectsState.projects,
    tasks: tasksState.tasks,
    agentRuns: t3State.runs,
    umbrellaChildren: t3State.umbrellaChildren,
    workStalls: stallsState.stalls,
  });

  return {
    feedbackForms,
    storage,
    feedbackApi,
    projectsState,
    tasksState,
    webhooksState,
    t3State,
    stallsState,
    recentProjects,
    activeProjects,
  };
}

type WorkspaceCollections = ReturnType<typeof useWorkspaceCollections>;

function isMissingLoadedTask(task: Task | null, isLoading: boolean, error: string | null): boolean {
  return task === null && !isLoading && error === null;
}

function useWorkspaceTaskLookup(
  route: WorkspaceRoute,
  flags: WorkspaceRouteFlags,
  health: HealthState,
  collections: WorkspaceCollections,
) {
  const { tasks, isLoading: isTasksLoading, error: tasksError } = collections.tasksState;
  const { recentProjects, t3State } = collections;
  const hierarchyMode = health.kind === "online" ? health.hierarchyMode : DEFAULT_HIERARCHY_MODE;

  const pageTask = route.name === "task" ? (findTaskByRef(route.ref, recentProjects, tasks) ?? null) : null;
  const pageTaskMissing = route.name === "task" && isMissingLoadedTask(pageTask, isTasksLoading, tasksError);

  const overlayRef = flags.activeTab !== "tasks" ? flags.viewTaskRef : undefined;
  const viewTask = overlayRef !== undefined ? (findTaskByRef(overlayRef, recentProjects, tasks) ?? null) : null;
  const viewTaskMissing = overlayRef !== undefined && isMissingLoadedTask(viewTask, isTasksLoading, tasksError);

  const mentionIndex = useMemo<MentionIndex | undefined>(
    () => (flags.activeTab === "tasks" ? undefined : buildMentionIndex(tasks, recentProjects)),
    [flags.activeTab, tasks, recentProjects],
  );
  const umbrellaIndex = useMemo(
    () =>
      flags.activeTab === "tasks"
        ? undefined
        : buildUmbrellaIndex({
            tasks,
            projects: recentProjects,
            runs: t3State.runs,
            runChildren: t3State.umbrellaChildren,
            mode: hierarchyMode,
          }),
    [flags.activeTab, tasks, recentProjects, t3State.runs, t3State.umbrellaChildren, hierarchyMode],
  );

  return { hierarchyMode, pageTask, pageTaskMissing, viewTask, viewTaskMissing, mentionIndex, umbrellaIndex };
}

async function runBlockedAwareChange(
  task: Task,
  status: TaskStatus,
  change: (choice: StatusChangeChoice) => Promise<Task>,
  setBlockedChange: Dispatch<SetStateAction<BlockedStatusChange | null>>,
): Promise<void> {
  try {
    await change({});
  } catch (err: unknown) {
    const blockedBy = blockedByFromError(err);
    if (blockedBy === undefined) throw err;
    setBlockedChange({ task, status, blockedBy, override: () => change({ overrideBlocked: true }) });
  }
}

async function uploadStagedAttachments(
  storage: StorageProvider,
  actorName: string,
  taskId: string,
  attachments: readonly AddAttachmentFileInput[] | undefined,
): Promise<void> {
  if (!attachments || attachments.length === 0) return;
  for (const file of attachments) {
    const added = await storage.addAttachment({ ...file, taskId }, { actor: actorName });
    dispatchRealtimeEvent({ type: "attachment.created", attachment: added });
  }
}

interface SubmitEditModalContext {
  readonly editing: Task | null;
  readonly storage: StorageProvider;
  readonly actorName: string;
  readonly saveTask: WorkspaceCollections["tasksState"]["saveTask"];
  readonly updateTask: WorkspaceCollections["tasksState"]["updateTask"];
  readonly setBlockedChange: Dispatch<SetStateAction<BlockedStatusChange | null>>;
}

async function submitEditModal(
  ctx: SubmitEditModalContext,
  input: CreateTaskInput,
  attachments?: readonly AddAttachmentFileInput[],
): Promise<void> {
  if (ctx.editing) {
    const editing = ctx.editing;
    const patch: UpdateTaskInput = {
      ...input,
      needsHuman: input.needsHuman ?? null,
      parentId: input.parentId ?? null,
      dependsOn: input.dependsOn ?? null,
      pendingApproval: undefined,
    };
    await runBlockedAwareChange(
      editing,
      input.status ?? editing.status,
      (choice) => ctx.updateTask(editing.id, patch, choice),
      ctx.setBlockedChange,
    );
    await uploadStagedAttachments(ctx.storage, ctx.actorName, editing.id, attachments);
    return;
  }
  const created = await ctx.saveTask(input);
  await uploadStagedAttachments(ctx.storage, ctx.actorName, created.id, attachments);
}

function useWorkspaceModals(
  route: WorkspaceRoute,
  pageTask: Task | null,
  actorName: string,
  collections: WorkspaceCollections,
) {
  const [editModalState, setEditModalState] = useState<{ isOpen: boolean; task: Task | null; openKey: number }>({
    isOpen: false,
    task: null,
    openKey: 0,
  });
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [blockedChange, setBlockedChange] = useState<BlockedStatusChange | null>(null);
  const openEditTask = (task: Task) => {
    setEditModalState((prev) => ({ isOpen: true, task, openKey: prev.openKey + 1 }));
  };
  const closeEditModal = () => {
    setEditModalState((prev) => ({ ...prev, isOpen: false, task: null }));
  };
  const confirmIfBlocked = (task: Task, status: TaskStatus, change: (choice: StatusChangeChoice) => Promise<Task>) =>
    runBlockedAwareChange(task, status, change, setBlockedChange);
  const submitCtx: SubmitEditModalContext = {
    editing: editModalState.task,
    storage: collections.storage,
    actorName,
    saveTask: collections.tasksState.saveTask,
    updateTask: collections.tasksState.updateTask,
    setBlockedChange,
  };
  const handleEditModalSubmit = (input: CreateTaskInput, attachments?: readonly AddAttachmentFileInput[]) =>
    submitEditModal(submitCtx, input, attachments);
  const handleDeleteTask = async (id: string) => {
    await collections.tasksState.deleteTask(id);
    if (route.name === "task" && pageTask?.id === id) navigate(hrefFor({ name: "tasks" }));
  };

  return {
    editModalState,
    openEditTask,
    closeEditModal,
    deleteTarget,
    setDeleteTarget,
    blockedChange,
    setBlockedChange,
    confirmIfBlocked,
    handleEditModalSubmit,
    handleDeleteTask,
  };
}

export function useWorkspaceState(mode: StorageMode, health: HealthState, route: WorkspaceRoute) {
  const [searchQuery, setSearchQuery] = useState("");
  const [railCollapsed, setRailCollapsedState] = useState<boolean>(() => readStoredRailCollapsed());
  const locationHref = useLocationHref();
  const { profile, user, currentRole, currentOrg } = useAuth();
  const actorName = profile?.displayName ?? user ?? "you";

  const setRailCollapsed = (collapsed: boolean) => {
    setRailCollapsedState(collapsed);
    writeStoredRailCollapsed(collapsed);
  };

  const routeFlags = deriveRouteFlags(route);
  const nav = createWorkspaceNavigation(routeFlags, locationHref);
  const collections = useWorkspaceCollections(mode, health, routeFlags);
  const taskLookup = useWorkspaceTaskLookup(route, routeFlags, health, collections);
  const modals = useWorkspaceModals(route, taskLookup.pageTask, actorName, collections);

  return {
    mode,
    health,
    route,
    searchQuery,
    setSearchQuery,
    railCollapsed,
    setRailCollapsed,
    currentRole,
    currentOrg,
    routeFlags,
    nav,
    collections,
    taskLookup,
    modals,
  };
}

export type WorkspaceState = ReturnType<typeof useWorkspaceState>;
