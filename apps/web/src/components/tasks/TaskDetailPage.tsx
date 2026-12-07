import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { TaskFeedbackClient } from "@bitig/api-client";
import {
  Archive,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit2,
  Link2,
  MessagesSquare,
  MoreHorizontal,
  ShieldCheck,
  ShieldQuestionMark,
  Trash2,
} from "lucide-react";
import {
  DEFAULT_HIERARCHY_MODE,
  checklistProgress,
  extractTaskMentions,
  formatDuration,
  getTaskTiming,
  hasExplicitUmbrellaMarker,
  taskCode,
  type AgentRun,
  type ChecklistItem,
  type DependencyLinks,
  type HierarchyLinks,
  type HierarchyMode,
  type Project,
  type RunNotificationLevel,
  type StorageProvider,
  type T3ModelCapability,
  type T3ProjectActiveSession,
  type Task,
  type TaskLinks,
  type TaskPriority,
  type TaskStatus,
} from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { taskRef } from "../../domain/task-ref";
import { useCheckpoints } from "../../hooks/useCheckpoints";
import { useComments } from "../../hooks/useComments";
import { useRunMilestones } from "../../hooks/useRunMilestones";
import { Link } from "../../routing/Link";
import { hrefFor, taskHref, taskPageHref, useLocationHref } from "../../routing/router";
import { newConversationHref, saveConversationTaskSeed } from "../conversations/conversation-model";
import { Markdown } from "../Markdown";
import { ChecklistView } from "./Checklist";
import { RunNotificationLevelToggle } from "./RunNotificationLevelToggle";
import { TaskRoleSelect } from "./TaskRoleSelect";
import { useRoleOptions } from "../../domain/task-roles";
import { TaskAttachments } from "./TaskAttachments";
import { TaskHandoffs } from "./TaskHandoffs";
import { RailSectionToggle } from "./RailSectionToggle";
import { TaskFeedbackPanel } from "./TaskFeedbackPanel";
import { isFeedbackTask } from "../../domain/feedback-tasks";
import {
  TaskComposer,
  type TaskCommentsT3Context,
} from "./TaskComments";
import { TaskT3Section } from "./TaskT3Section";
import { UmbrellaChildrenPanel } from "./UmbrellaChildrenPanel";
import { TaskChildrenList } from "./TaskChildrenList";
import { agentNameForT3, STATE_LABELS } from "./t3-run-state";
import { TaskRunActivityRow } from "./TaskRunActivityRow";
import { TaskRunBadge } from "./TaskRunBadge";
import { buildTimelineItems } from "./timeline/items";
import { initialsFor, STATUS_LABELS } from "./timeline/labels";
import { TimelineList } from "./timeline/TimelineList";
import {
  latestActivityAt,
  runLastActivityAt,
  taskRunBadge,
  threadUpdatedAtFor,
} from "./task-run-liveness";

export interface TaskDetailPageProps {
  readonly task: Task;
  readonly projects: Project[];
  /** Full workspace tasks used to render child chips and approve actions (#BIT-256). */
  readonly tasks?: readonly Task[] | undefined;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onArchive?: ((task: Task) => void) | undefined;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  readonly onChecklistChange?: ((task: Task, checklist: ChecklistItem[]) => Promise<unknown>) | undefined;
  readonly onNeedsHumanResolve?: ((task: Task) => void) | undefined;
  readonly onApprove?: ((task: Task) => void) | undefined;
  /** Updates the task's per-task run notification level, or resets to the project default (`null`) (#BIT-290). */
  readonly onNotificationLevelChange?: ((task: Task, level: RunNotificationLevel | null) => unknown) | undefined;
  /** Assigns or unassigns the task's role (#BIT-231); omit to hide the picker. */
  readonly onRoleChange?: ((task: Task, roleId: string | null) => unknown) | undefined;
  readonly storage?: StorageProvider | undefined;
  /** Loads the feedback behind a feedback task; omit to hide the Feedback panel (#BIT-181). */
  readonly feedbackApi?: Pick<TaskFeedbackClient, "getTaskFeedback"> | undefined;
  /** Explicit parent and child tasks for this task (#BIT-195). */
  readonly hierarchy?: HierarchyLinks | undefined;
  /** Workspace hierarchy mode (`"explicit"` or `"legacy"`). */
  readonly hierarchyMode?: HierarchyMode | undefined;
  readonly links?: TaskLinks | undefined;
  readonly dependencies?: DependencyLinks | undefined;
  readonly agentRun?: AgentRun | null | undefined;
  /** Cached T3 agent runs for showing per-child run-state chips (#BIT-256). */
  readonly agentRuns?: readonly AgentRun[] | undefined;
  /** Live T3 sessions, for the thread's `updatedAt` that drives the activity age (BIT-253). */
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  readonly now?: Date | undefined;
  readonly onTaskUpdated?: ((task: Task) => void) | undefined;
  /** Whether the workspace umbrella index recognizes this task as an umbrella task (#BIT-191). */
  readonly isUmbrella?: boolean | undefined;
}

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
  trivial: "Trivial",
};

const PRIORITY_BADGES: Record<TaskPriority, string> = {
  urgent: "bg-danger-soft text-danger border-danger/30 font-bold",
  high: "bg-accent-soft text-accent-ink border-accent/30 font-semibold",
  medium: "bg-rule-strong text-ink border-rule",
  low: "bg-paper-3 text-ink-2 border-rule",
  trivial: "bg-paper-3 text-ink-3 border-rule",
};

/**
 * Dedicated full-page task detail view (#BIT-168) structured as a chat-style thread:
 * description with subtasks first, followed by comments and inline events in chronological order,
 * a pinned composer and action bar at the bottom, and a side rail that collapses on narrow screens.
 */
export function TaskDetailPage({
  task,
  projects,
  tasks,
  onEdit,
  onDelete,
  onComplete,
  onStatusChange,
  onArchive,
  onMoveToBacklog,
  onChecklistChange,
  onNeedsHumanResolve,
  onApprove,
  onNotificationLevelChange,
  onRoleChange,
  storage,
  feedbackApi,
  hierarchy,
  hierarchyMode,
  links,
  dependencies,
  agentRun,
  agentRuns,
  activeSessions,
  now,
  onTaskUpdated,
  isUmbrella,
}: TaskDetailPageProps) {
  const roles = useRoleOptions();
  const locationHref = useLocationHref();
  const [pendingChecklist, setPendingChecklist] = useState<{
    readonly taskId: string;
    readonly items: ChecklistItem[];
  } | null>(null);
  const latestToggle = useRef(0);
  const [t3Context, setT3Context] = useState<
    (TaskCommentsT3Context & { readonly taskId: string }) | null
  >(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [dependsOnOpen, setDependsOnOpen] = useState(false);
  const [linkedTasksOpen, setLinkedTasksOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [needsHumanClearedAt, setNeedsHumanClearedAt] = useState<string | null>(null);
  const prevNeedsHumanRef = useRef<string | undefined>(task.needsHuman);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (prevNeedsHumanRef.current !== undefined && task.needsHuman === undefined) {
      setNeedsHumanClearedAt(new Date().toISOString());
    }
    prevNeedsHumanRef.current = task.needsHuman;
  }, [task.needsHuman]);

  useEffect(() => {
    if (!moreMenuOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setMoreMenuOpen(false);
      }
    }
    function handlePointerDown(e: MouseEvent) {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [moreMenuOpen]);

  const handleT3ContextChange = useCallback(
    (context: { run: AgentRun | null; capabilities: T3ModelCapability[] }) => {
      const run = context.run;
      setT3Context(run ? { taskId: run.taskId, run, capabilities: context.capabilities } : null);
    },
    [],
  );

  const project = projects.find((p) => p.id === task.projectId);
  const code = taskCode(task, project) ?? task.id;
  const isDone = task.status === "done" || task.status === "archived";
  const checklist = pendingChecklist?.taskId === task.id ? pendingChecklist.items : task.checklist;
  const subtaskStats = checklistProgress(checklist);
  const timing = getTaskTiming(task);
  const spentMs =
    task.startedAt !== undefined || task.completedAt !== undefined ? timing.spentMs : undefined;

  const activeRun =
    t3Context?.taskId === task.id
      ? t3Context.run
      : agentRun?.taskId === task.id
        ? agentRun
        : null;
  const effectiveT3Context: TaskCommentsT3Context | undefined =
    t3Context?.taskId === task.id
      ? t3Context
      : activeRun
        ? { run: activeRun, capabilities: [] }
        : undefined;
  const effectiveNow = now ?? new Date();
  const activeThreadUpdatedAt = threadUpdatedAtFor(activeRun, activeSessions ?? []);
  const headerRunBadge = taskRunBadge({
    run: activeRun,
    threadUpdatedAt: activeThreadUpdatedAt,
    taskUpdatedAt: task.updatedAt,
    taskStatus: task.status,
    taskNeedsHuman: task.needsHuman,
    taskPendingApproval: task.pendingApproval,
    now: effectiveNow,
  });
  const waitingForTaskId = activeRun?.waitingForTaskId;
  const waitingForCode =
    waitingForTaskId === undefined
      ? undefined
      : [
          ...(hierarchy?.children ?? []),
          ...(links?.mentions ?? []),
          ...(dependencies?.dependents ?? []),
        ].find((related) => related.id === waitingForTaskId)?.code;
  const effectiveHierarchyMode = hierarchyMode ?? DEFAULT_HIERARCHY_MODE;
  const hasCandidateChildren =
    isUmbrella === true ||
    (hierarchy?.children.length ?? 0) > 0 ||
    activeRun?.state === "waiting_subagent" ||
    activeRun?.waitingForTaskId !== undefined ||
    (effectiveHierarchyMode === "legacy" &&
      (hasExplicitUmbrellaMarker(task) ||
        Boolean(task.checklist?.some((item) => extractTaskMentions(item.text).length > 0)) ||
        (dependencies?.dependents.length ?? 0) > 0 ||
        (links?.mentions.length ?? 0) > 0));

  function toggleChecklist(current: Task, next: ChecklistItem[]) {
    if (!onChecklistChange) return;
    const toggle = ++latestToggle.current;
    setPendingChecklist({ taskId: current.id, items: next });
    void onChecklistChange(current, next)
      .catch(() => undefined)
      .finally(() => {
        if (latestToggle.current === toggle) setPendingChecklist(null);
      });
  }

  function handleCopyLink() {
    const shareUrl = new URL(taskPageHref( taskRef(task, projects) ), window.location.origin).href;
    void navigator.clipboard.writeText(shareUrl).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => {
      setCopied(false);
    }, 1500);
  }

  const creatorName = task.createdBy ?? "You";
  const isWaitingForHuman =
    activeRun?.state === "waiting_for_approval" || task.needsHuman !== undefined;

  return (
    <div
      data-testid="task-detail-page"
      className="flex min-h-0 flex-1 flex-col"
    >
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-2.5 border-b border-rule pb-3">
        <Link
          href={hrefFor({ name: "tasks" })}
          aria-label="Back to Tasks"
          className="inline-flex items-center gap-1 text-xs font-medium text-ink-3 transition-colors hover:text-ink focus-visible:outline-focus"
        >
          <ChevronLeft size={14} aria-hidden="true" />
          <span>Tasks</span>
        </Link>
        <span className="min-w-0 truncate text-xs text-ink-3">
          {project && (
            <>
              <Link
                href={hrefFor({ name: "tasks", projectId: project.id })}
                className="font-medium text-ink-2 transition-colors hover:text-ink focus-visible:outline-focus"
              >
                {project.name}
              </Link>
              {" / "}
            </>
          )}
          <strong className="font-mono font-semibold text-ink">{code}</strong>
        </span>

        <span className="flex-1" />

        <button
          type="button"
          onClick={handleCopyLink}
          aria-label="Copy link"
          title={copied ? "Copied!" : "Copy link"}
          className="inline-flex size-7 items-center justify-center rounded-md border border-rule bg-paper text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          {copied ? <Check size={13} aria-hidden="true" /> : <Link2 size={13} aria-hidden="true" />}
        </button>
      </div>

      {/* Header */}
      <header className="border-b border-rule py-3.5">
        <h1
          className={`m-0 mb-2 font-display text-xl font-bold tracking-tight text-ink ${
            isDone ? "line-through text-ink-3" : ""
          }`}
        >
          {task.title}
        </h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-pill border border-rule bg-paper-2 px-2.5 py-0.5 text-2xs font-semibold text-ink-2">
            {STATUS_LABELS[task.status]}
          </span>
          {task.priority && (
            <span
              className={`rounded-pill border px-2.5 py-0.5 text-2xs uppercase tracking-wider ${
                PRIORITY_BADGES[task.priority]
              }`}
            >
              {PRIORITY_LABELS[task.priority]}
            </span>
          )}
          {task.pendingApproval === true && (
            <span className="inline-flex items-center gap-1 rounded-pill border border-dashed border-rule-strong bg-paper-3 px-2.5 py-0.5 text-2xs font-semibold text-ink">
              <ShieldQuestionMark size={11} aria-hidden="true" />
              Awaiting approval
            </span>
          )}
          {isWaitingForHuman && (
            <WaitingChip
              t3={effectiveT3Context}
              needsHuman={task.needsHuman}
              lastActivityAt={
                activeRun?.state === "waiting_for_approval" ? headerRunBadge?.lastActivityAt : undefined
              }
              now={effectiveNow}
            />
          )}
          {headerRunBadge !== undefined && !(isWaitingForHuman && headerRunBadge.kind === "waiting_for_you") && (
            <TaskRunBadge badge={headerRunBadge} now={effectiveNow} />
          )}
          {spentMs !== undefined && (
            <span
              title="Active time spent on this task"
              className="inline-flex items-center gap-1 rounded-pill border border-accent/30 bg-accent-soft px-2.5 py-0.5 font-mono text-2xs font-semibold text-accent-ink"
            >
              <Clock size={11} aria-hidden="true" />
              {formatDuration(spentMs)}
            </span>
          )}
          {onNotificationLevelChange && (
            <RunNotificationLevelToggle
              placement="task-header"
              value={task.runNotificationLevel}
              projectDefault={project?.runNotificationLevel}
              onChange={(level) => onNotificationLevelChange(task, level)}
            />
          )}
          {onRoleChange && (
            <TaskRoleSelect
              roleId={task.roleId}
              roles={roles}
              disabled={task.status === "archived"}
              onChange={(roleId) => onRoleChange(task, roleId)}
            />
          )}
        </div>
      </header>

      {/* Shell: Main column (scrolling thread + pinned dock) and Side rail (collapsible on narrow screens) */}
      <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[minmax(0,1fr)_340px] md:grid-rows-[minmax(0,1fr)]">
        {/* Main column */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col md:border-r md:border-rule">
          {storage ? (
            <ThreadWithStorage
              key={task.id}
              task={task}
              storage={storage}
              creatorName={creatorName}
              checklist={checklist}
              onChecklistToggle={
                onChecklistChange
                  ? (next) => {
                      toggleChecklist(task, next);
                    }
                  : undefined
              }
              childrenPanel={
                <UmbrellaChildrenPanel
                  key={`children-${task.id}`}
                  task={task}
                  isUmbrella={isUmbrella}
                  hasCandidateChildren={hasCandidateChildren}
                  className="mb-0"
                />
              }
              t3={effectiveT3Context}
              threadUpdatedAt={activeThreadUpdatedAt}
              waitingForCode={waitingForCode}
              now={effectiveNow}
              needsHumanClearedAt={needsHumanClearedAt}
              onNeedsHumanResolve={
                task.needsHuman !== undefined && onNeedsHumanResolve
                  ? () => {
                      onNeedsHumanResolve(task);
                    }
                  : undefined
              }
              projectNotificationLevel={project?.runNotificationLevel}
              onNotificationLevelChange={
                onNotificationLevelChange
                  ? (level) => onNotificationLevelChange(task, level)
                  : undefined
              }
              actionRow={
                <ActionRow
                  task={task}
                  project={project}
                  code={code}
                  isDone={isDone}
                  moreMenuOpen={moreMenuOpen}
                  setMoreMenuOpen={setMoreMenuOpen}
                  moreMenuRef={moreMenuRef}
                  onStatusChange={onStatusChange}
                  onComplete={onComplete}
                  onEdit={onEdit}
                  onArchive={onArchive}
                  onMoveToBacklog={onMoveToBacklog}
                  onDelete={onDelete}
                  onApprove={onApprove}
                />
              }
            />
          ) : (
            <>
              <div
                data-testid="task-thread"
                className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain py-4 md:pr-4"
              >
                <DescriptionMessage
                  task={task}
                  creatorName={creatorName}
                  checklist={checklist}
                  onChecklistToggle={
                    onChecklistChange
                      ? (next) => {
                          toggleChecklist(task, next);
                        }
                      : undefined
                  }
                />
                <TaskRunActivityRow
                  run={activeRun}
                  agentName={agentNameForT3(effectiveT3Context)}
                  waitingForCode={waitingForCode}
                  lastActivityAt={runLastActivityAt({
                    run: activeRun,
                    threadUpdatedAt: activeThreadUpdatedAt,
                    taskUpdatedAt: task.updatedAt,
                  })}
                  now={effectiveNow}
                />
                <TimelineList
                  items={buildTimelineItems({
                    task,
                    comments: [],
                    checkpoints: [],
                    run: activeRun,
                    agentName: agentNameForT3(effectiveT3Context),
                    needsHumanClearedAt,
                  })}
                  task={task}
                  agentName={agentNameForT3(effectiveT3Context)}
                  isWaitingForHuman={isWaitingForHuman}
                  run={activeRun}
                  projectNotificationLevel={project?.runNotificationLevel}
                  onNotificationLevelChange={
                    onNotificationLevelChange
                      ? (level) => onNotificationLevelChange(task, level)
                      : undefined
                  }
                />
              </div>
              <div
                data-testid="task-dock"
                className="sticky bottom-0 z-sticky border-t border-rule bg-paper pt-2.5 md:pr-4"
              >
                <ActionRow
                  task={task}
                  project={project}
                  code={code}
                  isDone={isDone}
                  moreMenuOpen={moreMenuOpen}
                  setMoreMenuOpen={setMoreMenuOpen}
                  moreMenuRef={moreMenuRef}
                  onStatusChange={onStatusChange}
                  onComplete={onComplete}
                  onEdit={onEdit}
                  onArchive={onArchive}
                  onMoveToBacklog={onMoveToBacklog}
                  onDelete={onDelete}
                  onApprove={onApprove}
                />
              </div>
            </>
          )}
        </div>

        {/* Side rail (collapses into a details strip above the thread on narrow screens) */}
        <aside
          aria-label="Task details"
          className="order-first min-w-0 border-b border-rule md:order-none md:overflow-y-auto md:border-b-0 md:py-4 md:pl-4"
        >
          <button
            type="button"
            data-testid="mobile-details-toggle"
            aria-expanded={detailsOpen}
            onClick={() => {
              setDetailsOpen((prev) => !prev);
            }}
            className="flex w-full items-center justify-between gap-2 py-2.5 text-left text-xs font-semibold text-ink-2 md:hidden"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span>Details</span>
              {project && <span className="text-ink-3">· {project.name}</span>}
              {subtaskStats.total > 0 && (
                <span className="font-mono text-2xs text-ink-3">
                  · {subtaskStats.done}/{subtaskStats.total} subtasks
                </span>
              )}
              {activeRun && (
                <span className="rounded-pill bg-accent-soft px-2 py-0.5 text-2xs text-accent-ink">
                  {STATE_LABELS[activeRun.state]}
                </span>
              )}
            </span>
            {detailsOpen ? (
              <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-ink-3" />
            ) : (
              <ChevronRight size={14} aria-hidden="true" className="shrink-0 text-ink-3" />
            )}
          </button>

          <div
            data-testid="task-rail-content"
            className={`${detailsOpen ? "block pb-3" : "hidden"} md:block`}
          >
            <dl className="m-0 flex flex-col gap-3.5">
              <div>
                <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                  Agent run
                </dt>
                <dd className="m-0">
                  {activeRun && (
                    <div
                      data-testid="rail-agent-run-card"
                      className="mb-2 flex flex-col gap-1 rounded-md border border-rule bg-paper-2 p-2.5 text-2xs text-ink-2"
                    >
                      <strong className="flex items-center gap-1.5 font-semibold text-ink">
                        <span
                          className={`size-1.5 rounded-full ${
                            activeRun.state === "waiting_for_approval" || task.needsHuman !== undefined
                              ? "bg-accent"
                              : activeRun.state === "working"
                                ? "bg-ok"
                                : "bg-ink-3"
                          }`}
                          aria-hidden="true"
                        />
                        {activeRun.state === "waiting_for_approval" ||
                        (task.needsHuman !== undefined && activeRun.state !== "working")
                          ? "Waiting for input"
                          : STATE_LABELS[activeRun.state]}
                      </strong>
                      <span>
                        {agentNameForT3(effectiveT3Context)}
                        {activeRun.model ? ` · ${activeRun.model}` : ""}
                      </span>
                      <span className="text-ink-3">
                        Started{" "}
                        <time
                          dateTime={activeRun.startedAt}
                          title={formatFullTimestamp(activeRun.startedAt)}
                        >
                          {formatTimeAgo(activeRun.startedAt)}
                        </time>
                      </span>
                    </div>
                  )}
                  {storage ? (
                    <TaskT3Section
                      key={`t3-${task.id}`}
                      task={task}
                      project={project}
                      projects={projects}
                      storage={storage}
                      initialRun={agentRun}
                      hasUnfinishedDependencies={Boolean(
                        dependencies?.dependsOn.some(
                          (dep) => dep.status !== "done" && dep.status !== "archived",
                        ),
                      )}
                      onTaskUpdated={onTaskUpdated}
                      onT3ContextChange={handleT3ContextChange}
                    />
                  ) : !activeRun ? (
                    <span className="text-xs text-ink-3">No active run</span>
                  ) : null}
                </dd>
              </div>

              <div>
                <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                  Project
                </dt>
                <dd className="m-0 text-xs text-ink">{project?.name ?? "—"}</dd>
              </div>

              <div>
                <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                  Priority
                </dt>
                <dd className="m-0 text-xs text-ink">
                  {task.priority ? PRIORITY_LABELS[task.priority] : "—"}
                </dd>
              </div>

              <div>
                <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                  Subtasks
                </dt>
                <dd className="m-0 text-xs text-ink">
                  {subtaskStats.total > 0 ? (
                    <div className="w-full">
                      <span className="tabular-nums">
                        {subtaskStats.done} of {subtaskStats.total}
                      </span>
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-paper-2">
                        <i
                          className="block h-full bg-ok transition-all"
                          style={{
                            width: `${String(Math.round((subtaskStats.done / subtaskStats.total) * 100))}%`,
                          }}
                        />
                      </div>
                    </div>
                  ) : (
                    <span className="text-ink-3">None</span>
                  )}
                </dd>
              </div>

              {task.dueDate && (
                <div>
                  <dt className="mb-0.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                    Due date
                  </dt>
                  <dd className="m-0 font-mono text-xs text-ink">{task.dueDate}</dd>
                </div>
              )}

              {task.labels && task.labels.length > 0 && (
                <div>
                  <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                    Labels
                  </dt>
                  <dd className="m-0 flex flex-wrap gap-1">
                    {task.labels.map((label) => (
                      <span
                        key={label}
                        className="rounded-pill bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2"
                      >
                        #{label}
                      </span>
                    ))}
                  </dd>
                </div>
              )}

              {hierarchy?.parent && (
                <div>
                  <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                    Parent
                  </dt>
                  <dd className="m-0 flex flex-col gap-1 text-xs">
                    {(() => {
                      const parent = hierarchy.parent;
                      const closed = parent.status === "done" || parent.status === "archived";
                      return (
                        <Link
                          href={taskHref(parent.code ?? parent.id, locationHref)}
                          className={`inline-flex items-center gap-1.5 text-ink hover:text-accent-ink focus-visible:outline-focus ${
                            closed ? "line-through text-ink-3" : ""
                          }`}
                        >
                          <span className="font-mono font-semibold">{parent.code ?? parent.id}</span>
                          <span className="min-w-0 truncate">{parent.title}</span>
                        </Link>
                      );
                    })()}
                  </dd>
                </div>
              )}

              {hierarchy && hierarchy.children.length > 0 && (
                <TaskChildrenList
                  childrenTasks={hierarchy.children}
                  tasks={tasks}
                  agentRuns={agentRuns}
                  activeSessions={activeSessions}
                  now={effectiveNow}
                  onApprove={onApprove}
                  variant="rail"
                />
              )}

              <div>
                <dt className="mb-1">
                  <RailSectionToggle
                    expanded={dependsOnOpen}
                    controlsId="task-rail-depends-on"
                    onToggle={() => {
                      setDependsOnOpen((prev) => !prev);
                    }}
                  >
                    Depends on
                  </RailSectionToggle>
                </dt>
                <dd
                  id="task-rail-depends-on"
                  hidden={!dependsOnOpen}
                  className="m-0 flex flex-col gap-1 text-xs"
                >
                  {dependencies && dependencies.dependsOn.length > 0 ? (
                    dependencies.dependsOn.map((dep) => {
                      const closed = dep.status === "done" || dep.status === "archived";
                      return (
                        <Link
                          key={dep.id}
                          href={taskHref(dep.code ?? dep.id, locationHref)}
                          className={`inline-flex items-center gap-1.5 text-ink hover:text-accent-ink focus-visible:outline-focus ${
                            closed ? "line-through text-ink-3" : ""
                          }`}
                        >
                          {closed ? (
                            <Check size={12} aria-hidden="true" className="shrink-0 text-ok" />
                          ) : (
                            <Clock size={12} aria-hidden="true" className="shrink-0 text-ink-3" />
                          )}
                          <span className="font-mono font-semibold">{dep.code ?? dep.id}</span>
                          <span className="min-w-0 truncate">{dep.title}</span>
                        </Link>
                      );
                    })
                  ) : (
                    <span className="text-ink-3">None</span>
                  )}
                </dd>
              </div>

              {dependencies && dependencies.dependents.length > 0 && (
                <div>
                  <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
                    Blocks
                  </dt>
                  <dd className="m-0 flex flex-col gap-1 text-xs">
                    {dependencies.dependents.map((dep) => (
                      <Link
                        key={dep.id}
                        href={taskHref(dep.code ?? dep.id, locationHref)}
                        className="inline-flex items-center gap-1.5 text-ink hover:text-accent-ink focus-visible:outline-focus"
                      >
                        <span className="font-mono font-semibold">{dep.code ?? dep.id}</span>
                        <span className="min-w-0 truncate">{dep.title}</span>
                      </Link>
                    ))}
                  </dd>
                </div>
              )}

              {links && (links.mentions.length > 0 || links.mentionedIn.length > 0) && (
                <div>
                  <dt className="mb-1">
                    <RailSectionToggle
                      expanded={linkedTasksOpen}
                      controlsId="task-rail-linked-tasks"
                      onToggle={() => {
                        setLinkedTasksOpen((prev) => !prev);
                      }}
                    >
                      Linked tasks
                    </RailSectionToggle>
                  </dt>
                  <dd
                    id="task-rail-linked-tasks"
                    hidden={!linkedTasksOpen}
                    className="m-0 flex flex-col gap-1 text-xs"
                  >
                    {[...links.mentions, ...links.mentionedIn].map((linked) => (
                      <Link
                        key={linked.id}
                        href={taskHref(linked.code ?? linked.id, locationHref)}
                        className="inline-flex items-center gap-1.5 text-ink hover:text-accent-ink focus-visible:outline-focus"
                      >
                        <span className="font-mono font-semibold">{linked.code ?? linked.id}</span>
                        <span className="min-w-0 truncate">{linked.title}</span>
                      </Link>
                    ))}
                  </dd>
                </div>
              )}

              <div>
                <dt className="sr-only">Attachments</dt>
                <dd className="m-0">
                  {storage && <TaskHandoffs key={`handoffs-${task.id}`} taskId={task.id} />}
                  {storage ? (
                    <TaskAttachments
                      key={`attachments-${task.id}`}
                      storage={storage}
                      taskId={task.id}
                    />
                  ) : (
                    <span className="text-xs text-ink-3">No attachments</span>
                  )}
                </dd>
              </div>
            </dl>

            {feedbackApi && isFeedbackTask(task) && (
              <TaskFeedbackPanel key={`feedback-${task.id}`} task={task} feedbackApi={feedbackApi} />
            )}

            <div className="mt-4 border-t border-rule pt-3 text-2xs text-ink-3">
              <div>
                Created{task.createdBy ? ` by ${task.createdBy}` : ""} ·{" "}
                <time dateTime={task.createdAt} title={formatFullTimestamp(task.createdAt)}>
                  {formatTimeAgo(task.createdAt)}
                </time>
              </div>
              <div className="mt-0.5">
                Updated{task.updatedBy ? ` by ${task.updatedBy}` : ""} ·{" "}
                <time dateTime={task.updatedAt} title={formatFullTimestamp(task.updatedAt)}>
                  {formatTimeAgo(task.updatedAt)}
                </time>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function WaitingChip({
  t3,
  needsHuman,
  lastActivityAt,
  now = new Date(),
}: {
  readonly t3: TaskCommentsT3Context | undefined;
  readonly needsHuman: string | undefined;
  readonly lastActivityAt?: string | undefined;
  readonly now?: Date | undefined;
}) {
  const agentName = agentNameForT3(t3);
  const label =
    t3 !== undefined ? `${agentName} is waiting for you` : needsHuman ? `Needs you: ${needsHuman}` : "Waiting for you";
  return (
    <span
      data-testid="task-waiting-chip"
      className="inline-flex items-center gap-1.5 rounded-pill border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-2xs font-semibold text-accent-ink"
    >
      <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
      <span>{label}</span>
      {lastActivityAt !== undefined && (
        <>
          <span aria-hidden="true">·</span>
          <time dateTime={lastActivityAt} title={formatFullTimestamp(lastActivityAt)} className="font-normal">
            {formatTimeAgo(lastActivityAt, now)}
          </time>
        </>
      )}
    </span>
  );
}

function DescriptionMessage({
  task,
  creatorName,
  checklist,
  onChecklistToggle,
}: {
  readonly task: Task;
  readonly creatorName: string;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly onChecklistToggle?: ((next: ChecklistItem[]) => void) | undefined;
}) {
  return (
    <article
      aria-label="Task description"
      className="grid grid-cols-[28px_minmax(0,1fr)] gap-2.5"
    >
      <div
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-md border border-rule bg-paper-2 text-2xs font-bold text-ink-2"
      >
        {initialsFor(creatorName)}
      </div>
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-baseline gap-2 text-2xs text-ink-3">
          <strong className="text-xs font-semibold text-ink">{creatorName}</strong>
          <span className="rounded bg-paper-2 px-1.5 py-0.5 text-2xs font-medium text-ink-3">
            Description
          </span>
          <time dateTime={task.createdAt} title={formatFullTimestamp(task.createdAt)}>
            {formatTimeAgo(task.createdAt)}
          </time>
        </div>
        <div className="rounded-md border border-rule bg-paper-2/40 p-3">
          {task.description ? (
            <Markdown content={task.description} className="text-sm text-ink" />
          ) : (
            <p className="m-0 text-sm text-ink-3">No description</p>
          )}
          {(Boolean(checklist && checklist.length > 0) || Boolean(onChecklistToggle)) && (
            <div className="mt-3 border-t border-rule pt-2.5">
              <ChecklistView
                checklist={checklist}
                task={task}
                onToggle={onChecklistToggle}
              />
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function ThreadWithStorage({
  task,
  storage,
  creatorName,
  checklist,
  onChecklistToggle,
  childrenPanel,
  t3,
  threadUpdatedAt,
  waitingForCode,
  now,
  needsHumanClearedAt,
  onNeedsHumanResolve,
  projectNotificationLevel,
  onNotificationLevelChange,
  actionRow,
}: {
  readonly task: Task;
  readonly storage: StorageProvider;
  readonly creatorName: string;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly onChecklistToggle?: ((next: ChecklistItem[]) => void) | undefined;
  readonly childrenPanel?: React.ReactNode;
  readonly t3?: TaskCommentsT3Context | undefined;
  readonly threadUpdatedAt?: string | undefined;
  readonly waitingForCode?: string | undefined;
  readonly now?: Date | undefined;
  readonly needsHumanClearedAt: string | null;
  readonly onNeedsHumanResolve?: (() => void) | undefined;
  readonly projectNotificationLevel?: RunNotificationLevel | undefined;
  readonly onNotificationLevelChange?: ((level: RunNotificationLevel | null) => unknown) | undefined;
  readonly actionRow: React.ReactNode;
}) {
  const { comments, addComment, deleteComment } = useComments(storage, task.id);
  const threadRef = useRef<HTMLDivElement>(null);
  const addCommentAndFollow = useCallback(
    async (body: string) => {
      const added = await addComment(body);
      // The chat is newest-first, so the person's new message sits at the top of the thread.
      if (threadRef.current) threadRef.current.scrollTop = 0;
      return added;
    },
    [addComment],
  );
  const { checkpoints } = useCheckpoints(storage, task.id);
  const { milestones, error: milestonesError } = useRunMilestones(task.id, t3 !== undefined);

  const lastAgentAuthor = useMemo(() => {
    for (let i = comments.length - 1; i >= 0; i--) {
      const c = comments[i];
      if (c?.authorType === "agent" && c.author) return c.author;
    }
    return undefined;
  }, [comments]);

  const agentName = agentNameForT3(t3, lastAgentAuthor);
  const isWaitingForHuman =
    t3?.run.state === "waiting_for_approval" || task.needsHuman !== undefined;
  const chatLastActivityAt = runLastActivityAt({
    run: t3?.run,
    threadUpdatedAt,
    checkpointAt: latestActivityAt(checkpoints.map((checkpoint) => checkpoint.createdAt)),
    taskUpdatedAt: task.updatedAt,
  });

  const timelineItems = useMemo(
    () =>
      buildTimelineItems({
        task,
        comments,
        checkpoints,
        run: t3?.run ?? null,
        agentName,
        needsHumanClearedAt,
        milestones,
        now,
      }),
    [task, comments, checkpoints, t3?.run, agentName, needsHumanClearedAt, milestones, now],
  );

  return (
    <>
      <div
        ref={threadRef}
        data-testid="task-thread"
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain py-4 md:pr-4"
      >
        <DescriptionMessage
          task={task}
          creatorName={creatorName}
          checklist={checklist}
          onChecklistToggle={onChecklistToggle}
        />

        {childrenPanel}

        <TaskRunActivityRow
          run={t3?.run}
          agentName={agentName}
          waitingForCode={waitingForCode}
          lastActivityAt={chatLastActivityAt}
          now={now}
        />

        {milestonesError !== null && (
          <p role="alert" className="m-0 ml-9 text-2xs text-danger">
            {milestonesError}
          </p>
        )}

        <TimelineList
          items={timelineItems}
          task={task}
          storage={storage}
          agentName={agentName}
          isWaitingForHuman={isWaitingForHuman}
          run={t3?.run}
          projectNotificationLevel={projectNotificationLevel}
          onNotificationLevelChange={onNotificationLevelChange}
          onDeleteComment={(id) => {
            void deleteComment(id).catch(() => undefined);
          }}
        />
      </div>

      <div
        data-testid="task-dock"
        className="sticky bottom-0 z-sticky border-t border-rule bg-paper pt-2.5 md:pr-4"
      >
        <TaskComposer
          key={task.id}
          taskId={task.id}
          addComment={addCommentAndFollow}
          storage={storage}
          t3={t3}
          needsHuman={task.needsHuman !== undefined}
          onResolve={onNeedsHumanResolve}
          agentName={agentName}
        />
        {actionRow}
      </div>
    </>
  );
}

function ActionRow({
  task,
  project,
  code,
  isDone,
  moreMenuOpen,
  setMoreMenuOpen,
  moreMenuRef,
  onStatusChange,
  onComplete,
  onEdit,
  onArchive,
  onMoveToBacklog,
  onDelete,
  onApprove,
}: {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly code: string;
  readonly isDone: boolean;
  readonly moreMenuOpen: boolean;
  readonly setMoreMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  readonly moreMenuRef: React.RefObject<HTMLDivElement | null>;
  readonly onStatusChange: (task: Task, status: TaskStatus) => void;
  readonly onComplete: (task: Task) => void;
  readonly onEdit: (task: Task) => void;
  readonly onArchive?: ((task: Task) => void) | undefined;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  readonly onDelete: (task: Task) => void;
  readonly onApprove?: ((task: Task) => void) | undefined;
}) {
  return (
    <div
      data-testid="task-action-row"
      className="flex flex-wrap items-center gap-1.5 py-2.5"
    >
      <select
        aria-label="Change status"
        value={task.status}
        onChange={(e) => {
          onStatusChange(task, e.target.value as TaskStatus);
        }}
        className="rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 text-xs font-semibold text-ink focus-visible:outline-focus"
      >
        <option value="todo">To Do</option>
        <option value="in_progress">In Progress</option>
        <option value="done">Done</option>
        <option value="archived">Archived</option>
      </select>

      {task.pendingApproval === true && (
        <>
          {onApprove && (
            <button
              type="button"
              onClick={() => {
                onApprove(task);
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-ok/30 bg-ok-soft px-3 py-1.5 text-xs font-semibold text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus"
            >
              <ShieldCheck size={14} aria-hidden="true" />
              Approve
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onDelete(task);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-3 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-paper-2 focus-visible:outline-focus"
          >
            <Trash2 size={14} aria-hidden="true" />
            Reject
          </button>
        </>
      )}

      {!isDone && (
        <button
          type="button"
          onClick={() => {
            onComplete(task);
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          <CheckCircle2 size={14} aria-hidden="true" />
          Complete
        </button>
      )}

      {project && !project.archived && (
        <Link
          href={newConversationHref(project, code)}
          onClick={() => {
            saveConversationTaskSeed({
              code,
              title: task.title,
              description: task.description,
              status: task.status,
            });
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          <MessagesSquare size={14} aria-hidden="true" />
          Discuss this task
        </Link>
      )}

      <button
        type="button"
        onClick={() => {
          onEdit(task);
        }}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
      >
        <Edit2 size={14} aria-hidden="true" />
        Edit
      </button>

      {task.status !== "archived" && onArchive && (
        <button
          type="button"
          onClick={() => {
            onArchive(task);
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          <Archive size={14} aria-hidden="true" />
          Archive
        </button>
      )}

      <span className="flex-1" />

      <div ref={moreMenuRef} className="relative">
        <button
          type="button"
          aria-label="More actions"
          aria-haspopup="menu"
          aria-expanded={moreMenuOpen}
          onClick={() => {
            setMoreMenuOpen((prev) => !prev);
          }}
          className="inline-flex items-center justify-center rounded-md border border-rule p-1.5 text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          <MoreHorizontal size={15} aria-hidden="true" />
        </button>

        {moreMenuOpen && (
          <div
            role="menu"
            aria-label="More actions"
            className="absolute right-0 bottom-full z-overlay mb-1.5 flex min-w-[160px] flex-col rounded-md border border-rule bg-paper p-1 shadow-lg"
          >
            {task.pendingApproval !== true && onMoveToBacklog && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreMenuOpen(false);
                  onMoveToBacklog(task);
                }}
                className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
              >
                Move to backlog
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMoreMenuOpen(false);
                onDelete(task);
              }}
              className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs font-medium text-danger transition-colors hover:bg-danger-soft focus-visible:outline-focus"
            >
              <Trash2 size={13} aria-hidden="true" />
              Delete
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
