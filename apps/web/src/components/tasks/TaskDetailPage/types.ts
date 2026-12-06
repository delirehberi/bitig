import type { TaskFeedbackClient } from "@bitig/api-client";
import type {
  AgentRun,
  ChecklistItem,
  DependencyLinks,
  HierarchyLinks,
  HierarchyMode,
  Project,
  RunNotificationLevel,
  StorageProvider,
  T3ProjectActiveSession,
  Task,
  TaskLinks,
  TaskStatus,
} from "@bitig/core";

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
