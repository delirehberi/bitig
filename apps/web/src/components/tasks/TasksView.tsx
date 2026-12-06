import { useMemo, useState } from "react";
import { Ban, CornerDownRight, Hand, Kanban, List, MessageSquareText, Plus, ShieldQuestionMark, X } from "lucide-react";
import type { TaskFeedbackActionResult, TaskFeedbackClient } from "@bitig/api-client";
import {
  DEFAULT_HIERARCHY_MODE,
  blockedByFromError,
  buildMentionIndex,
  buildUmbrellaIndex,
  dependencyLinks,
  hierarchyLinks,
  isHiddenUnderUmbrella,
  compareTasks,
  type AgentRun,
  type AgentRunChild,
  type T3ProjectActiveSession,
  type CreateTaskInput,
  type HierarchyMode,
  type Project,
  type StorageProvider,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type UpdateTaskInput,
} from "@bitig/core";
import { TaskBoard, type TaskMove } from "./TaskBoard";
import { TaskList } from "./TaskList";
import { TaskDetailModal } from "./TaskDetailModal";
import { TaskModal } from "./TaskModal";
import { DeleteTaskDialog } from "./DeleteTaskDialog";
import { BlockedTaskDialog, type BlockedStatusChange } from "./BlockedTaskDialog";
import type { AddAttachmentFileInput } from "../../hooks/useAttachments";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import type { StatusChangeChoice } from "../../hooks/useTasks";
import { findTaskByRef, taskRef } from "../../domain/task-ref";
import { isFeedbackTask } from "../../domain/feedback-tasks";
import { FeedbackMergeDialog } from "./FeedbackMergeDialog";
import { FeedbackTaskControlsContext, type FeedbackTaskControls } from "./feedback-task-controls";
import { buildBlockersResolver } from "../../domain/task-mentions";
import { navigate, taskPageHref } from "../../routing/router";

/** localStorage key remembering the "Show subtasks" toolbar toggle (#BIT-256). */
export const SHOW_SUBTASKS_STORAGE_KEY = "bitig:show-subtasks";

function localStorageOrNull(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    const storage = window.localStorage as Storage | undefined;
    return typeof storage?.getItem === "function" && typeof storage.setItem === "function"
      ? storage
      : null;
  } catch {
    return null;
  }
}

function readShowSubtasks(): boolean {
  const storage = localStorageOrNull();
  if (!storage) return false;
  try {
    return storage.getItem(SHOW_SUBTASKS_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeShowSubtasks(value: boolean): void {
  const storage = localStorageOrNull();
  if (!storage) return;
  try {
    storage.setItem(SHOW_SUBTASKS_STORAGE_KEY, value ? "true" : "false");
  } catch {
    // Ignore storage write failures (private browsing, quota, or stubbed environments).
  }
}

interface TasksViewProps {
  readonly tasks: Task[];
  readonly projects: Project[];
  readonly agentRuns?: readonly AgentRun[] | undefined;
  /** Live T3 sessions, for each run's thread `updatedAt` on the cards (BIT-253). */
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  readonly umbrellaChildren?: readonly AgentRunChild[] | undefined;
  readonly hierarchyMode?: HierarchyMode | undefined;
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly selectedProjectId?: string | undefined;
  readonly onSelectProject: (id: string | undefined) => void;
  /** Shows only the tasks waiting on a person. */
  readonly needsHumanOnly?: boolean;
  readonly onNeedsHumanOnlyChange?: (only: boolean) => void;
  /** Shows only the tasks an agent or webhook created that wait for approval. */
  readonly awaitingApprovalOnly?: boolean;
  readonly onAwaitingApprovalOnlyChange?: (only: boolean) => void;
  /** Shows only the tasks waiting on unfinished dependencies. */
  readonly blockedOnly?: boolean;
  readonly onBlockedOnlyChange?: (only: boolean) => void;
  /** The task shown in the detail view, by ticket code or ID; it lives in the URL so it can be shared. */
  readonly viewTaskRef?: string | undefined;
  /** Opens a task's detail view (its code, or ID while it has none), or closes it with `undefined`. */
  readonly onViewTaskChange: (ref: string | undefined) => void;
  readonly onSaveTask: (input: CreateTaskInput) => Promise<Task>;
  /** A change to in_progress or done is refused while dependencies are unfinished, unless `choice` overrides. */
  readonly onUpdateTask: (id: string, patch: UpdateTaskInput, choice?: StatusChangeChoice) => Promise<Task>;
  readonly onCompleteTask: (id: string, choice?: StatusChangeChoice) => Promise<Task>;
  readonly onDeleteTask: (id: string) => Promise<void>;
  readonly searchQuery: string;
  /** Loads and saves comments in the task detail view; omit to hide them. */
  readonly storage?: StorageProvider | undefined;
  /** Reviews feedback tasks (merge, reject, spam) and loads their details; omit to hide those actions (#BIT-181). */
  readonly feedbackApi?: TaskFeedbackClient | undefined;
}

/** Returns `ids` without `id`, keeping the same set when `id` is absent. */
function withoutId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
  if (!ids.has(id)) return ids;
  const next = new Set(ids);
  next.delete(id);
  return next;
}

const ICON_SIZE = 16;

export function TasksView({
  tasks,
  projects,
  agentRuns,
  activeSessions,
  umbrellaChildren,
  hierarchyMode,
  isLoading,
  error,
  selectedProjectId,
  onSelectProject,
  needsHumanOnly = false,
  onNeedsHumanOnlyChange,
  awaitingApprovalOnly = false,
  onAwaitingApprovalOnlyChange,
  blockedOnly = false,
  onBlockedOnlyChange,
  viewTaskRef,
  onViewTaskChange,
  onSaveTask,
  onUpdateTask,
  onCompleteTask,
  onDeleteTask,
  searchQuery,
  storage,
  feedbackApi,
}: TasksViewProps) {
  const [viewMode, setViewMode] = useState<"board" | "list">("board");
  const [priorityFilter, setPriorityFilter] = useState<TaskPriority | "">("");
  const [feedbackOnly, setFeedbackOnly] = useState(false);
  const [showSubtasks, setShowSubtasks] = useState<boolean>(() => readShowSubtasks());
  const [selectedFeedbackIds, setSelectedFeedbackIds] = useState<ReadonlySet<string>>(() => new Set());
  const [mergeSource, setMergeSource] = useState<Task | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  function toggleShowSubtasks() {
    setShowSubtasks((prev) => {
      const next = !prev;
      writeShowSubtasks(next);
      return next;
    });
  }

  const [modalState, setModalState] = useState<{
    isOpen: boolean;
    task: Task | null;
    openKey: number;
  }>({
    isOpen: false,
    task: null,
    openKey: 0,
  });

  function openTaskModal(task: Task | null) {
    setModalState((prev) => ({
      isOpen: true,
      task,
      openKey: prev.openKey + 1,
    }));
  }

  function closeTaskModal() {
    setModalState((prev) => ({
      ...prev,
      isOpen: false,
      task: null,
    }));
  }

  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [blockedChange, setBlockedChange] = useState<BlockedStatusChange | null>(null);
  // Resolved on every render so the detail modal follows updates and closes when the task is deleted.
  const viewTask = viewTaskRef === undefined ? null : (findTaskByRef(viewTaskRef, projects, tasks) ?? null);
  const mentionIndex = useMemo(() => buildMentionIndex(tasks, projects), [tasks, projects]);
  const tasksById = useMemo(() => new Map(tasks.map((task) => [task.id, task])), [tasks]);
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
  // Finished tasks wait on nothing, whatever their dependencies.
  const isBlocked = (task: Task) =>
    task.status !== "done" && task.status !== "archived" && blockersOf(task).length > 0;
  const viewTaskMissing = viewTaskRef !== undefined && viewTask === null && !isLoading && error === null;

  function openTask(task: Task) {
    navigate(taskPageHref(taskRef(task, projects)));
  }

  function closeTask() {
    onViewTaskChange(undefined);
  }

  const needsHumanCount = tasks.filter(
    (task) => task.needsHuman !== undefined && (!selectedProjectId || task.projectId === selectedProjectId),
  ).length;
  const awaitingApprovalCount = tasks.filter(
    (task) => task.pendingApproval === true && (!selectedProjectId || task.projectId === selectedProjectId),
  ).length;
  const feedbackCount = tasks.filter(
    (task) =>
      task.pendingApproval === true &&
      isFeedbackTask(task) &&
      (!selectedProjectId || task.projectId === selectedProjectId),
  ).length;
  const blockedCount = tasks.filter(
    (task) => isBlocked(task) && (!selectedProjectId || task.projectId === selectedProjectId),
  ).length;

  // Any active search or attention/priority filter reveals matching umbrella children (#BIT-256).
  // Project filter alone does not bypass hiding.
  const hasActiveFilter =
    searchQuery.trim().length > 0 ||
    priorityFilter !== "" ||
    needsHumanOnly ||
    blockedOnly ||
    awaitingApprovalOnly;
  const hideUmbrellaChildren =
    effectiveHierarchyMode === "explicit" && !showSubtasks && !hasActiveFilter;

  // Sorted here because local updates (a status or order change) don't re-sort `tasks`.
  const filteredTasks = tasks.filter((task) => {
    if (selectedProjectId && task.projectId !== selectedProjectId) {
      return false;
    }
    if (hideUmbrellaChildren && isHiddenUnderUmbrella(task, tasksById, effectiveHierarchyMode)) {
      return false;
    }
    if (needsHumanOnly && task.needsHuman === undefined) {
      return false;
    }
    if (awaitingApprovalOnly && task.pendingApproval !== true) {
      return false;
    }
    if (awaitingApprovalOnly && feedbackOnly && !isFeedbackTask(task)) {
      return false;
    }
    if (blockedOnly && !isBlocked(task)) {
      return false;
    }
    if (priorityFilter && task.priority !== priorityFilter) {
      return false;
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      const matchesTitle = task.title.toLowerCase().includes(q);
      const matchesDesc = task.description.toLowerCase().includes(q);
      const matchesLabel = task.labels?.some((l) => l.toLowerCase().includes(q));
      if (!matchesTitle && !matchesDesc && !matchesLabel) {
        return false;
      }
    }
    return true;
  }).sort(compareTasks);

  /**
   * Runs a change that may start or complete `task`. When unfinished dependencies block it, asks
   * the person to confirm and, if they do, runs it again with the override. Other errors propagate.
   */
  async function confirmIfBlocked(
    task: Task,
    status: TaskStatus,
    change: (choice: StatusChangeChoice) => Promise<Task>,
  ): Promise<void> {
    try {
      await change({});
    } catch (err: unknown) {
      const blockedBy = blockedByFromError(err);
      if (blockedBy === undefined) throw err;
      setBlockedChange({ task, status, blockedBy, override: () => change({ overrideBlocked: true }) });
    }
  }

  function handleComplete(task: Task) {
    void confirmIfBlocked(task, "done", (choice) => onCompleteTask(task.id, choice));
  }

  async function uploadStagedAttachments(
    taskId: string,
    attachments: readonly AddAttachmentFileInput[] | undefined,
  ) {
    if (!storage || !attachments || attachments.length === 0) return;
    for (const file of attachments) {
      const added = await storage.addAttachment({ ...file, taskId }, { actor: "you" });
      dispatchRealtimeEvent({ type: "attachment.created", attachment: added });
    }
  }

  async function handleModalSubmit(
    input: CreateTaskInput,
    attachments?: readonly AddAttachmentFileInput[],
  ) {
    const editing = modalState.task;
    if (editing) {
      // The form leaves needsHuman out when its field is empty; null clears a flag the task had.
      // Editing never touches approval: only Approve clears it.
      const patch: UpdateTaskInput = {
        ...input,
        needsHuman: input.needsHuman ?? null,
        parentId: input.parentId ?? null,
        dependsOn: input.dependsOn ?? null,
        pendingApproval: undefined,
      };
      await confirmIfBlocked(editing, input.status ?? editing.status, (choice) =>
        onUpdateTask(editing.id, patch, choice),
      );
      await uploadStagedAttachments(editing.id, attachments);
    } else {
      const created = await onSaveTask(input);
      await uploadStagedAttachments(created.id, attachments);
    }
  }

  function handleApprove(task: Task) {
    void onUpdateTask(task.id, { pendingApproval: null, status: "todo" });
  }

  function handleMoveToBacklog(task: Task) {
    void onUpdateTask(task.id, { pendingApproval: true, status: "todo" });
  }

  async function handleStatusChange(task: Task, status: TaskStatus) {
    await confirmIfBlocked(task, status, (choice) => onUpdateTask(task.id, { status }, choice));
  }

  // Review actions and bulk selection exist only in the Awaiting approval view, on pending feedback cards.
  const feedbackControls: FeedbackTaskControls | null =
    feedbackApi && awaitingApprovalOnly
      ? {
          onMerge: (task) => {
            setMergeSource(task);
          },
          onReject: (task) => {
            rejectFeedbackTasks([task]);
          },
          onSpam: (task) => {
            markFeedbackTasksAsSpam([task]);
          },
          selectedIds: selectedFeedbackIds,
          onToggleSelect: (task) => {
            setSelectedFeedbackIds((prev) => {
              const next = new Set(prev);
              if (next.has(task.id)) next.delete(task.id);
              else next.add(task.id);
              return next;
            });
          },
        }
      : null;
  const selectedFeedback = feedbackControls
    ? filteredTasks.filter((task) => selectedFeedbackIds.has(task.id) && task.pendingApproval === true && isFeedbackTask(task))
    : [];

  /** Removes feedback tasks one at a time, announcing each removal; stops at the first failure. */
  async function removeFeedbackTasks(
    targets: readonly Task[],
    action: (task: Task) => Promise<TaskFeedbackActionResult>,
  ): Promise<void> {
    setFeedbackError(null);
    for (const task of targets) {
      try {
        const result = await action(task);
        dispatchRealtimeEvent({ type: "task.deleted", id: result.deletedTaskId });
        setSelectedFeedbackIds((prev) => withoutId(prev, result.deletedTaskId));
      } catch (err: unknown) {
        setFeedbackError(err instanceof Error ? err.message : "The feedback action failed.");
        return;
      }
    }
  }

  function rejectFeedbackTasks(targets: readonly Task[]): void {
    if (!feedbackApi) return;
    const api = feedbackApi;
    void removeFeedbackTasks(targets, (task) => api.rejectTaskFeedback(task.id));
  }

  function markFeedbackTasksAsSpam(targets: readonly Task[]): void {
    if (!feedbackApi) return;
    const api = feedbackApi;
    void removeFeedbackTasks(targets, (task) => api.markTaskFeedbackSpam(task.id));
  }

  async function mergeFeedback(target: Task): Promise<void> {
    if (!feedbackApi || !mergeSource) {
      throw new Error("Merging feedback is unavailable right now.");
    }
    const result = await feedbackApi.mergeTaskFeedback(mergeSource.id, target.id);
    dispatchRealtimeEvent({ type: "task.deleted", id: result.deletedTaskId });
    // The target gained a comment; a resync refreshes its counts.
    dispatchRealtimeEvent({ type: "sync" });
    setSelectedFeedbackIds((prev) => withoutId(prev, result.deletedTaskId));
  }

  async function handleMove(moves: readonly TaskMove[]) {
    for (const { task, patch } of moves) {
      await confirmIfBlocked(task, patch.status ?? task.status, (choice) => onUpdateTask(task.id, patch, choice));
    }
  }

  return (
    <FeedbackTaskControlsContext.Provider value={feedbackControls}>
    <div className="flex flex-col gap-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="m-0 font-display text-2xl font-bold tracking-tight text-ink">Tasks</h1>
          <p className="m-0 text-sm text-ink-2">Keep track of your agent and human tasks</p>
        </div>

        <button
          type="button"
          onClick={() => {
            openTaskModal(null);
          }}
          disabled={projects.length === 0}
          title={projects.length === 0 ? "Create a project first" : undefined}
          className="inline-flex items-center gap-2 self-start rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
        >
          <Plus size={ICON_SIZE} />
          New Task
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-paper p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
            <span>Project:</span>
            <select
              value={selectedProjectId ?? ""}
              onChange={(e) => {
                onSelectProject(e.target.value ? e.target.value : undefined);
              }}
              className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
            >
              <option value="">All Projects ({projects.length})</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
            <span>Priority:</span>
            <select
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value as TaskPriority | "");
              }}
              className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
            >
              <option value="">All Priorities</option>
              <option value="urgent">Urgent</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
              <option value="trivial">Trivial</option>
            </select>
          </label>

          <button
            type="button"
            aria-pressed={needsHumanOnly}
            onClick={() => {
              onNeedsHumanOnlyChange?.(!needsHumanOnly);
            }}
            title="Show only tasks waiting on a person"
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus ${
              needsHumanOnly
                ? "border-accent/30 bg-accent-soft text-accent-ink"
                : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
            }`}
          >
            <Hand size={14} aria-hidden="true" />
            Needs you ({needsHumanCount})
          </button>

          <button
            type="button"
            aria-pressed={awaitingApprovalOnly}
            onClick={() => {
              onAwaitingApprovalOnlyChange?.(!awaitingApprovalOnly);
            }}
            title="Show only tasks an agent or webhook created that wait for your approval"
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus ${
              awaitingApprovalOnly
                ? "border-dashed border-rule-strong bg-paper-3 text-ink"
                : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
            }`}
          >
            <ShieldQuestionMark size={14} aria-hidden="true" />
            Awaiting approval ({awaitingApprovalCount})
          </button>

          {awaitingApprovalOnly && (
            <button
              type="button"
              aria-pressed={feedbackOnly}
              onClick={() => {
                setFeedbackOnly(!feedbackOnly);
              }}
              title="Show only feedback submissions waiting for your review"
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus ${
                feedbackOnly
                  ? "border-dashed border-rule-strong bg-paper-3 text-ink"
                  : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
              }`}
            >
              <MessageSquareText size={14} aria-hidden="true" />
              Feedback ({feedbackCount})
            </button>
          )}

          <button
            type="button"
            aria-pressed={blockedOnly}
            onClick={() => {
              onBlockedOnlyChange?.(!blockedOnly);
            }}
            title="Show only tasks waiting on unfinished dependencies"
            className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus ${
              blockedOnly
                ? "border-danger/30 bg-danger-soft text-danger"
                : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
            }`}
          >
            <Ban size={14} aria-hidden="true" />
            Blocked ({blockedCount})
          </button>

          {effectiveHierarchyMode === "explicit" && (
            <button
              type="button"
              data-testid="toggle-show-subtasks"
              aria-pressed={showSubtasks}
              onClick={toggleShowSubtasks}
              title="Show child tasks of open umbrellas on the board and list"
              className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-focus ${
                showSubtasks
                  ? "border-rule-strong bg-paper-3 text-ink"
                  : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
              }`}
            >
              <CornerDownRight size={14} aria-hidden="true" />
              Show subtasks
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 border-l border-rule pl-3">
          <button
            type="button"
            onClick={() => {
              setViewMode("board");
            }}
            title="Board view"
            aria-label="Board view"
            className={`rounded-md p-1.5 transition-colors ${
              viewMode === "board"
                ? "bg-paper-2 text-ink shadow-xs"
                : "text-ink-3 hover:text-ink"
            }`}
          >
            <Kanban size={ICON_SIZE} />
          </button>
          <button
            type="button"
            onClick={() => {
              setViewMode("list");
            }}
            title="List view"
            aria-label="List view"
            className={`rounded-md p-1.5 transition-colors ${
              viewMode === "list"
                ? "bg-paper-2 text-ink shadow-xs"
                : "text-ink-3 hover:text-ink"
            }`}
          >
            <List size={ICON_SIZE} />
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
        >
          {error}
        </div>
      )}

      {feedbackError && (
        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
        >
          {feedbackError}
        </div>
      )}

      {selectedFeedback.length > 0 && (
        <div
          role="region"
          aria-label="Bulk feedback actions"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-rule-strong bg-paper-3 p-3 text-xs"
        >
          <span className="font-semibold text-ink">{selectedFeedback.length} selected</span>
          <button
            type="button"
            onClick={() => {
              rejectFeedbackTasks(selectedFeedback);
            }}
            className="rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1 font-semibold text-danger focus-visible:outline-focus"
          >
            Reject selected
          </button>
          <button
            type="button"
            onClick={() => {
              markFeedbackTasksAsSpam(selectedFeedback);
            }}
            className="rounded-md border border-danger/30 bg-paper px-2.5 py-1 font-semibold text-danger focus-visible:outline-focus"
          >
            Mark selected as spam
          </button>
          <button
            type="button"
            onClick={() => {
              setSelectedFeedbackIds(new Set());
            }}
            className="rounded-md border border-rule bg-paper px-2.5 py-1 font-semibold text-ink-2 hover:text-ink focus-visible:outline-focus"
          >
            Clear selection
          </button>
        </div>
      )}

      {viewTaskMissing && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2"
        >
          <span>
            No task <span className="font-mono font-semibold text-ink">{viewTaskRef}</span> was found. It may have
            been deleted, or its project key changed.
          </span>
          <button
            type="button"
            onClick={closeTask}
            aria-label="Dismiss"
            className="rounded-md p-1 text-ink-3 hover:text-ink focus-visible:outline-focus"
          >
            <X size={ICON_SIZE} aria-hidden="true" />
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              className="h-64 animate-pulse rounded-lg border border-rule bg-paper-2"
            />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-rule bg-paper-2 p-12 text-center">
          <h3 className="m-0 font-display text-base font-bold text-ink">No projects yet</h3>
          <p className="m-0 mt-1 max-w-sm text-xs text-ink-2">
            Every task belongs to a project. Please create a project first before adding tasks.
          </p>
        </div>
      ) : viewMode === "board" ? (
        <TaskBoard
          tasks={filteredTasks}
          allTasks={tasks}
          projects={projects}
          agentRuns={agentRuns}
          activeSessions={activeSessions}
          umbrellaChildren={umbrellaChildren}
          umbrellaIndex={umbrellaIndex}
          hierarchyMode={effectiveHierarchyMode}
          showProject={!selectedProjectId}
          onView={openTask}
          onEdit={(t) => {
            openTaskModal(t);
          }}
          onDelete={(t) => {
            setDeleteTarget(t);
          }}
          onComplete={handleComplete}
          onStatusChange={(t, s) => {
            void handleStatusChange(t, s);
          }}
          onApprove={handleApprove}
          onMoveToBacklog={handleMoveToBacklog}
          onMove={(moves) => {
            void handleMove(moves);
          }}
        />
      ) : (
        <TaskList
          tasks={filteredTasks}
          allTasks={tasks}
          projects={projects}
          agentRuns={agentRuns}
          activeSessions={activeSessions}
          umbrellaChildren={umbrellaChildren}
          umbrellaIndex={umbrellaIndex}
          hierarchyMode={effectiveHierarchyMode}
          showProject={!selectedProjectId}
          onView={openTask}
          onEdit={(t) => {
            openTaskModal(t);
          }}
          onDelete={(t) => {
            setDeleteTarget(t);
          }}
          onComplete={handleComplete}
          onStatusChange={(t, s) => {
            void handleStatusChange(t, s);
          }}
          onApprove={handleApprove}
          onMoveToBacklog={handleMoveToBacklog}
        />
      )}

      <TaskDetailModal
        task={viewTask}
        projects={projects}
        tasks={tasks}
        agentRun={viewTask ? agentRuns?.find((r) => r.taskId === viewTask.id) : undefined}
        agentRuns={agentRuns}
        activeSessions={activeSessions}
        isUmbrella={viewTask ? umbrellaIndex.isUmbrella(viewTask.id) : false}
        hierarchy={viewTask ? hierarchyLinks(viewTask, tasks, projects) : undefined}
        hierarchyMode={effectiveHierarchyMode}
        onClose={closeTask}
        onEdit={(t) => {
          closeTask();
          openTaskModal(t);
        }}
        onDelete={(t) => {
          closeTask();
          setDeleteTarget(t);
        }}
        onComplete={handleComplete}
        onArchive={(t) => {
          closeTask();
          void handleStatusChange(t, "archived");
        }}
        onChecklistChange={(t, checklist) => onUpdateTask(t.id, { checklist })}
        onNeedsHumanResolve={(t) => {
          void onUpdateTask(t.id, { needsHuman: null });
        }}
        onApprove={handleApprove}
        onNotificationLevelChange={(t, runNotificationLevel) =>
          onUpdateTask(t.id, { runNotificationLevel })
        }
        onRoleChange={(t, roleId) => onUpdateTask(t.id, { roleId })}
        onMoveToBacklog={handleMoveToBacklog}
        storage={storage}
        feedbackApi={feedbackApi}
        links={viewTask ? mentionIndex.linksFor(viewTask) : undefined}
        dependencies={viewTask ? dependencyLinks(viewTask, tasks, projects) : undefined}
      />

      {/* Keyed so each open remounts the form; its fields are seeded from `task` only on mount. */}
      <TaskModal
        key={`${modalState.task?.id ?? "new"}-${String(modalState.openKey)}`}
        isOpen={modalState.isOpen}
        task={modalState.task}
        projects={projects}
        defaultProjectId={selectedProjectId}
        tasks={tasks}
        storage={storage}
        onClose={closeTaskModal}
        onSubmit={handleModalSubmit}
      />

      <FeedbackMergeDialog
        source={mergeSource}
        tasks={tasks}
        projects={projects}
        onClose={() => {
          setMergeSource(null);
        }}
        onConfirm={mergeFeedback}
      />

      <BlockedTaskDialog
        change={blockedChange}
        onClose={() => {
          setBlockedChange(null);
        }}
      />

      <DeleteTaskDialog
        isOpen={Boolean(deleteTarget)}
        task={deleteTarget}
        onClose={() => {
          setDeleteTarget(null);
        }}
        onConfirm={onDeleteTask}
      />
    </div>
    </FeedbackTaskControlsContext.Provider>
  );
}
