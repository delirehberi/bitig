import type { Project, RunNotificationLevel, T3ProjectMapping, Task } from "@bitig/core";
import type { ProjectDetailTab } from "../../../routing/router";
import type { ResolvedProjectActiveSession } from "../activeSessions";

export type { ProjectDetailTab };

export interface ProjectDetailPageProps {
  readonly project: Project;
  readonly tasks: readonly Task[];
  readonly activeSessions?: readonly ResolvedProjectActiveSession[];
  readonly tab: ProjectDetailTab;
  /** Shows the Feedback tab (cloudflare mode only). */
  readonly feedbackFormsEnabled?: boolean | undefined;
  readonly canEditFeedbackForms?: boolean | undefined;
  /** Shows the Memory tab (cloudflare mode, #BIT-234). */
  readonly memoryEnabled?: boolean | undefined;
  readonly canEditMemory?: boolean | undefined;
  /** Lets an organisation owner register or unregister the project's T3 host folder. */
  readonly canManageHostFolder?: boolean | undefined;
  readonly onMappingChange?: ((projectId: string, mapping: T3ProjectMapping | undefined) => void) | undefined;
  readonly onNotificationLevelChange?: ((project: Project, level: RunNotificationLevel) => unknown) | undefined;
  readonly onEdit: (project: Project) => void;
  readonly onDelete: (project: Project) => void;
  readonly onSelectTasks: (projectId: string) => void;
  readonly onArchive?: ((project: Project) => void) | undefined;
  readonly onRecover?: ((project: Project) => void) | undefined;
}

export type TabLabel = readonly [ProjectDetailTab, string];
