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
} from "@bitig/core";
import type { TaskCommentsT3Context } from "../TaskComments";

export interface TaskDetailModalProps {
  readonly task: Task | null;
  readonly projects: Project[];
  /** Full workspace tasks used to render child chips and approve actions (#BIT-256). */
  readonly tasks?: readonly Task[] | undefined;
  readonly onClose: () => void;
  readonly onEdit: (task: Task) => void;
  readonly onDelete: (task: Task) => void;
  readonly onComplete: (task: Task) => void;
  readonly onArchive?: ((task: Task) => void) | undefined;
  readonly onMoveToBacklog?: ((task: Task) => void) | undefined;
  /** Saves a checked or unchecked subtask; omit to show the checklist read-only. */
  readonly onChecklistChange?: ((task: Task, checklist: ChecklistItem[]) => Promise<unknown>) | undefined;
  /** Clears the needs-human flag once a person has answered; omit to show it read-only. */
  readonly onNeedsHumanResolve?: ((task: Task) => void) | undefined;
  /** Approves a task an agent or webhook created; omit to show the flag read-only. */
  readonly onApprove?: ((task: Task) => void) | undefined;
  /** Updates the task's per-task run notification level, or resets to the project default (`null`) (#BIT-290). */
  readonly onNotificationLevelChange?: ((task: Task, level: RunNotificationLevel | null) => unknown) | undefined;
  /** Assigns or unassigns the task's role (#BIT-231); omit to hide the picker. */
  readonly onRoleChange?: ((task: Task, roleId: string | null) => unknown) | undefined;
  /** Loads and saves the task's comments; omit to hide them. */
  readonly storage?: StorageProvider | undefined;
  /** Loads the feedback behind a feedback task; omit to hide the Feedback panel (#BIT-181). */
  readonly feedbackApi?: Pick<TaskFeedbackClient, "getTaskFeedback"> | undefined;
  /** Explicit parent and child tasks for this task (#BIT-195). */
  readonly hierarchy?: HierarchyLinks | undefined;
  /** Workspace hierarchy mode (`"explicit"` or `"legacy"`). */
  readonly hierarchyMode?: HierarchyMode | undefined;
  /** The tasks this task mentions and the tasks that mention it; omit to hide them. */
  readonly links?: TaskLinks | undefined;
  /** The tasks this task depends on and the tasks waiting on it; omit to hide them. */
  readonly dependencies?: DependencyLinks | undefined;
  /** Cached T3 agent run for immediate display before live status settles. */
  readonly agentRun?: AgentRun | null | undefined;
  /** Cached T3 agent runs for showing per-child run-state chips (#BIT-256). */
  readonly agentRuns?: readonly AgentRun[] | undefined;
  /** Live T3 sessions for child run activity age (#BIT-256). */
  readonly activeSessions?: readonly T3ProjectActiveSession[] | undefined;
  readonly now?: Date | undefined;
  /** Whether the workspace umbrella index recognizes this task as an umbrella task (#BIT-191). */
  readonly isUmbrella?: boolean | undefined;
}

export type TaskT3ModalContext = TaskCommentsT3Context & {
  readonly taskId: string;
};
