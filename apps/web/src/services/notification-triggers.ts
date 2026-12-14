import {
  DEFAULT_RUN_NOTIFICATION_LEVEL,
  FEEDBACK_LABEL,
  shouldNotifyBatchFinished,
  shouldNotifyRunMilestone,
  shouldNotifyRunState,
  shouldNotifyTaskEvent,
  type AgentRun,
  type AgentRunChild,
  type AgentRunState,
  type RealtimeEvent,
  type RunMilestone,
  type RunNotificationLevel,
  type Task,
  type WorkStall,
} from "@bitig/core";
import { hrefFor } from "../routing/route-href";
import type { NotificationIntent } from "./notifications";
import {
  batchFinishedSignal,
  feedbackVariant,
  milestoneSignal,
  runSignals,
  taskSignals,
  type Signal,
} from "./notification-signals";

/** How a notification names a task: its ticket code (or ID) and title. */
interface TaskLabel {
  readonly ref: string;
  readonly title: string;
}

export interface TriggerLabels {
  readonly forTask: (task: Task) => TaskLabel;
  /** Agent runs carry only a task ID; undefined when the task is not loaded. */
  readonly forTaskId: (taskId: string) => TaskLabel | undefined;
  /**
   * Resolves the effective run notification level for a task (#BIT-290).
   * When provided, every run, milestone, batch, and task event is filtered by this level.
   */
  readonly levelForTask?: (taskId: string, task?: Task) => RunNotificationLevel;
}

const UNKNOWN_TASK_TITLE = "Task";

function intentTitle(label: TaskLabel): string {
  return `${label.ref} · ${label.title}`;
}

/**
 * Turns realtime events into notifications only on meaningful transitions (#BIT-169, #BIT-191, #BIT-290).
 *
 * Each task, run, milestone, stall, or umbrella batch is remembered so a signal is announced once
 * when it becomes active and forgotten when it clears. `observe*` methods record loaded state
 * silently. Filtered events still record their state so changing a task's notification level later
 * never replays past events.
 */
export class NotificationTracker {
  private readonly active = new Map<string, ReadonlySet<string>>();
  private readonly runStates = new Map<string, AgentRunState>();
  private readonly runningChildrenByParent = new Map<string, Set<string>>();
  private readonly seenMilestonesByTask = new Map<string, Set<string>>();
  private readonly seenStallIds = new Set<string>();

  /** Records loaded tasks as the baseline without announcing anything. */
  observeTasks(tasks: readonly Task[]): void {
    for (const task of tasks) this.reconcile(`task:${task.id}`, taskSignals(task));
  }

  /** Records loaded agent runs as the baseline without announcing anything. */
  observeRuns(runs: readonly AgentRun[]): void {
    for (const run of runs) {
      this.runStates.set(run.id, run.state);
      if (run.state === "waiting_subagent") {
        this.active.delete(`batch:${run.taskId}`);
      }
      this.reconcile(`run:${run.id}`, runSignals(run));
    }
  }

  /** Records loaded run milestones as the baseline without announcing anything (#BIT-290). */
  observeMilestones(milestones: readonly RunMilestone[]): void {
    for (const milestone of milestones) {
      this.recordMilestone(milestone);
    }
  }

  /** Records already-open stalls as seen so page loads never re-alert (#BIT-457). */
  observeWorkStalls(stalls: readonly Pick<WorkStall, "id" | "clearedAt">[]): void {
    for (const stall of stalls) {
      if (stall.clearedAt === null) this.seenStallIds.add(stall.id);
    }
  }

  /** Records loaded umbrella child rows as the baseline without announcing anything (#BIT-191). */
  observeRunChildren(children: readonly AgentRunChild[]): void {
    const grouped = new Map<string, Set<string>>();
    const parents = new Set<string>();
    for (const child of children) {
      parents.add(child.parentTaskId);
      if (child.state === "running") {
        let running = grouped.get(child.parentTaskId);
        if (!running) {
          running = new Set<string>();
          grouped.set(child.parentTaskId, running);
        }
        running.add(child.childTaskId);
      }
    }
    for (const parentTaskId of parents) {
      const running = grouped.get(parentTaskId) ?? new Set<string>();
      this.runningChildrenByParent.set(parentTaskId, running);
      if (running.size > 0) {
        this.active.delete(`batch:${parentTaskId}`);
      } else {
        this.reconcile(`batch:${parentTaskId}`, [batchFinishedSignal(parentTaskId)]);
      }
    }
  }

  /** Returns the notifications an event should raise; empty when it is not a new transition or filtered out. */
  handleEvent(event: RealtimeEvent, labels: TriggerLabels): NotificationIntent[] {
    switch (event.type) {
      case "task.created":
        return this.handleTaskCreated(event.task, labels);
      case "task.updated":
        return this.handleTaskUpdated(event.task, labels);
      case "task.deleted":
        return this.handleTaskDeleted(event.id);
      case "agent_run.updated":
        return this.handleAgentRunUpdated(event.run, labels);
      case "run_milestone.saved":
        return this.handleMilestoneSaved(event.milestone, labels);
      case "agent_run_child.updated":
        return this.handleRunChildUpdated(event.child, labels);
      case "work_stall.updated":
        return this.handleWorkStallUpdated(event.stall, labels);
      default:
        return [];
    }
  }

  private handleTaskCreated(task: Task, labels: TriggerLabels): NotificationIntent[] {
    // A task created as done did not transition to done; only open requests announce.
    const fresh = this.reconcile(`task:${task.id}`, taskSignals(task));
    if (!shouldNotifyTaskEvent(resolveTaskLevel(task, labels))) return [];
    const label = labels.forTask(task);
    const isFeedback = task.labels?.includes(FEEDBACK_LABEL) === true;
    return fresh
      .filter((signal) => signal.trigger !== "taskCompleted")
      .map((signal) => toIntent(createdTaskSignal(signal, isFeedback), label));
  }

  private handleTaskUpdated(task: Task, labels: TriggerLabels): NotificationIntent[] {
    const fresh = this.reconcile(`task:${task.id}`, taskSignals(task));
    if (!shouldNotifyTaskEvent(resolveTaskLevel(task, labels))) return [];
    const label = labels.forTask(task);
    return fresh.map((signal) => toIntent(signal, label));
  }

  private handleTaskDeleted(id: string): NotificationIntent[] {
    this.active.delete(`task:${id}`);
    this.active.delete(`batch:${id}`);
    this.runningChildrenByParent.delete(id);
    this.seenMilestonesByTask.delete(id);
    return [];
  }

  private handleAgentRunUpdated(run: AgentRun, labels: TriggerLabels): NotificationIntent[] {
    const label = resolveLabelById(labels, run.taskId);
    const previousState = this.runStates.get(run.id);
    this.runStates.set(run.id, run.state);
    if (run.state === "waiting_subagent") {
      this.active.delete(`batch:${run.taskId}`);
    }
    const level = labels.levelForTask?.(run.taskId);
    const freshRunSignals = this.reconcile(`run:${run.id}`, runSignals(run));
    const signals = filterRunSignals(freshRunSignals, level, run.state);
    if (this.didSubagentBatchFinish(run.taskId, previousState, run.state)) {
      signals.push(...this.collectFinishedBatchSignals(run.taskId, level));
    }
    return signals.map((signal) => toIntent(signal, label));
  }

  private didSubagentBatchFinish(
    taskId: string,
    previousState: AgentRunState | undefined,
    nextState: AgentRunState,
  ): boolean {
    if (previousState !== "waiting_subagent" || nextState !== "working") return false;
    return (this.runningChildrenByParent.get(taskId)?.size ?? 0) === 0;
  }

  private collectFinishedBatchSignals(taskId: string, level: RunNotificationLevel | undefined): Signal[] {
    const freshBatchSignals = this.reconcile(`batch:${taskId}`, [batchFinishedSignal(taskId)]);
    return level === undefined || shouldNotifyBatchFinished(level) ? freshBatchSignals : [];
  }

  private handleMilestoneSaved(milestone: RunMilestone, labels: TriggerLabels): NotificationIntent[] {
    const fresh = this.recordMilestone(milestone);
    if (fresh === null) return [];
    const level = labels.levelForTask?.(milestone.taskId) ?? DEFAULT_RUN_NOTIFICATION_LEVEL;
    if (!shouldNotifyRunMilestone(level, milestone.detail)) return [];
    return [toIntent(fresh, resolveLabelById(labels, milestone.taskId))];
  }

  private handleRunChildUpdated(child: AgentRunChild, labels: TriggerLabels): NotificationIntent[] {
    if (child.state === "running") {
      this.markChildRunning(child.parentTaskId, child.childTaskId);
      return [];
    }
    if (!this.markChildFinishedAndAllDone(child.parentTaskId, child.childTaskId)) {
      return [];
    }
    const signals = this.collectFinishedBatchSignals(child.parentTaskId, labels.levelForTask?.(child.parentTaskId));
    const label = resolveLabelById(labels, child.parentTaskId);
    return signals.map((signal) => toIntent(signal, label));
  }

  private handleWorkStallUpdated(stall: WorkStall, labels: TriggerLabels): NotificationIntent[] {
    if (stall.clearedAt !== null) {
      this.seenStallIds.delete(stall.id);
      return [];
    }
    if (this.seenStallIds.has(stall.id)) return [];
    this.seenStallIds.add(stall.id);
    if (stall.updatedAt !== stall.detectedAt) return [];
    if (stall.taskId !== null) {
      const level = labels.levelForTask?.(stall.taskId);
      if (level !== undefined && !shouldNotifyTaskEvent(level)) return [];
    }
    return [stallToIntent(stall, labels)];
  }

  private markChildRunning(parentTaskId: string, childTaskId: string): void {
    let running = this.runningChildrenByParent.get(parentTaskId);
    if (!running) {
      running = new Set<string>();
      this.runningChildrenByParent.set(parentTaskId, running);
    }
    running.add(childTaskId);
    this.active.delete(`batch:${parentTaskId}`);
  }

  private markChildFinishedAndAllDone(parentTaskId: string, childTaskId: string): boolean {
    const running = this.runningChildrenByParent.get(parentTaskId);
    if (!running || running.size === 0) return false;
    running.delete(childTaskId);
    return running.size === 0;
  }

  /** Records a milestone as seen and returns its signal if it has not been announced yet. */
  private recordMilestone(milestone: RunMilestone): Signal | null {
    const signal = milestoneSignal(milestone);
    if (milestone.detail.kind === "run_summary") {
      const [fresh] = this.reconcile(`run:${milestone.runId}`, [signal]);
      return fresh ?? null;
    }
    let seen = this.seenMilestonesByTask.get(milestone.taskId);
    if (!seen) {
      seen = new Set<string>();
      this.seenMilestonesByTask.set(milestone.taskId, seen);
    }
    if (seen.has(signal.tag)) return null;
    seen.add(signal.tag);
    return signal;
  }

  /** Replaces an entity's active signals and returns the ones that were not active before. */
  private reconcile(entity: string, signals: readonly Signal[]): Signal[] {
    const previous = this.active.get(entity);
    const fresh = signals.filter((signal) => previous?.has(signal.tag) !== true);
    if (signals.length === 0) this.active.delete(entity);
    else this.active.set(entity, new Set(signals.map((signal) => signal.tag)));
    return fresh;
  }
}

function resolveTaskLevel(task: Task, labels: TriggerLabels): RunNotificationLevel {
  return labels.levelForTask?.(task.id, task) ?? task.runNotificationLevel ?? DEFAULT_RUN_NOTIFICATION_LEVEL;
}

function createdTaskSignal(signal: Signal, isFeedback: boolean): Signal {
  return isFeedback && signal.trigger === "awaitingApproval" ? feedbackVariant(signal) : signal;
}

function resolveLabelById(labels: TriggerLabels, taskId: string): TaskLabel {
  return labels.forTaskId(taskId) ?? { ref: taskId, title: UNKNOWN_TASK_TITLE };
}

function filterRunSignals(
  signals: readonly Signal[],
  level: RunNotificationLevel | undefined,
  state: AgentRunState,
): Signal[] {
  return level === undefined || shouldNotifyRunState(level, state) ? [...signals] : [];
}

function toIntent(signal: Signal, label: TaskLabel): NotificationIntent {
  return {
    tag: signal.tag,
    trigger: signal.trigger,
    title: intentTitle(label),
    body: signal.reason,
    taskRef: label.ref,
  };
}

function stallToIntent(stall: WorkStall, labels: TriggerLabels): NotificationIntent {
  if (stall.taskId !== null) {
    const label = resolveLabelById(labels, stall.taskId);
    return {
      tag: `bitig:stall:${stall.id}`,
      trigger: "workStalled",
      title: `${label.ref} stalled · ${label.title}`,
      body: stall.reason,
      taskRef: label.ref,
      href: hrefFor({ name: "task", ref: label.ref }),
    };
  }
  return {
    tag: `bitig:stall:${stall.id}`,
    trigger: "workStalled",
    title: "Queue stalled",
    body: stall.reason,
    taskRef: "",
    href: hrefFor({ name: "queue" }),
  };
}
