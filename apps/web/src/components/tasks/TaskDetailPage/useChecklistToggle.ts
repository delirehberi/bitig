import { useRef, useState } from "react";
import type { ChecklistItem, Task } from "@bitig/core";
import type { TaskDetailPageProps } from "./types";

/** Shows a toggled checklist immediately, until the latest save settles. */
export function useChecklistToggle(
  task: Task,
  onChecklistChange: TaskDetailPageProps["onChecklistChange"],
) {
  const [pendingChecklist, setPendingChecklist] = useState<{
    readonly taskId: string;
    readonly items: ChecklistItem[];
  } | null>(null);
  const latestToggle = useRef(0);

  const checklist = pendingChecklist?.taskId === task.id ? pendingChecklist.items : task.checklist;
  const onChecklistToggle = onChecklistChange
    ? (next: ChecklistItem[]) => {
        const toggle = ++latestToggle.current;
        setPendingChecklist({ taskId: task.id, items: next });
        void onChecklistChange(task, next)
          .catch(() => undefined)
          .finally(() => {
            if (latestToggle.current === toggle) setPendingChecklist(null);
          });
      }
    : undefined;

  return { checklist, onChecklistToggle };
}
