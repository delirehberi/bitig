import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentRun, ChecklistItem, T3ModelCapability, Task } from "@bitig/core";
import type { TaskDetailModalProps, TaskT3ModalContext } from "./types";

export function useEscapeToClose(isOpen: boolean, onClose: () => void) {
  useEffect(() => {
    if (!isOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);
}

export function useTaskDetailModalState(onChecklistChange: TaskDetailModalProps["onChecklistChange"]) {
  // A toggled checklist shows at once and gives way to the saved task once the save settles
  // (or reverts if it fails). Only the latest toggle clears it, so quick clicks don't flicker.
  const [pendingChecklist, setPendingChecklist] = useState<{
    readonly taskId: string;
    readonly items: ChecklistItem[];
  } | null>(null);
  const latestToggle = useRef(0);
  // The T3 run and model list, reported by TaskT3Section for the comment box's model picker.
  const [t3Context, setT3Context] = useState<TaskT3ModalContext | null>(null);

  const handleT3ContextChange = useCallback(
    (context: { run: AgentRun | null; capabilities: T3ModelCapability[]; hasPermissionRequest?: boolean }) => {
      const run = context.run;
      setT3Context(run ? { ...context, taskId: run.taskId, run } : null);
    },
    [],
  );

  function resolveChecklist(current: Task): ChecklistItem[] | undefined {
    return pendingChecklist?.taskId === current.id ? pendingChecklist.items : current.checklist;
  }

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

  return {
    t3Context,
    handleT3ContextChange,
    resolveChecklist,
    toggleChecklist,
  };
}
