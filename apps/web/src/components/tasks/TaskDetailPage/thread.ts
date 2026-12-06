import type { ReactNode } from "react";
import type { ChecklistItem, RunNotificationLevel, Task } from "@bitig/core";
import type { TaskRunContext } from "./useTaskRunContext";

export const THREAD_CLASS =
  "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain py-4 md:pr-4";
export const DOCK_CLASS = "sticky bottom-0 z-sticky border-t border-rule bg-paper pt-2.5 md:pr-4";

/** What both threads (with and without storage) need. */
export interface ThreadProps {
  readonly task: Task;
  readonly creatorName: string;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly onChecklistToggle?: ((next: ChecklistItem[]) => void) | undefined;
  readonly run: TaskRunContext;
  readonly needsHumanClearedAt: string | null;
  readonly projectNotificationLevel?: RunNotificationLevel | undefined;
  readonly onNotificationLevelChange?: ((level: RunNotificationLevel | null) => unknown) | undefined;
  readonly actionRow: ReactNode;
}
