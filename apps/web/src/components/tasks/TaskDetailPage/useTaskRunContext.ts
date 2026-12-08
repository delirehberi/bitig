import { useCallback, useState } from "react";
import type { AgentRun, T3ModelCapability } from "@bitig/core";
import type { TaskCommentsT3Context } from "../TaskComments";
import { taskRunBadge, threadUpdatedAtFor } from "../task-run-liveness";
import type { TaskDetailPageProps } from "./types";
import { findWaitingForCode } from "./utils";

type ReportedContext = TaskCommentsT3Context & { readonly taskId: string };

/** The run shown for this task: what the T3 section reports wins over the cached `agentRun`. */
function useActiveRun(taskId: string, agentRun: AgentRun | null | undefined) {
  const [t3Context, setT3Context] = useState<ReportedContext | null>(null);

  const handleT3ContextChange = useCallback(
    (context: { run: AgentRun | null; capabilities: T3ModelCapability[]; hasPermissionRequest?: boolean }) => {
      const run = context.run;
      setT3Context(run ? { ...context, taskId: run.taskId, run } : null);
    },
    [],
  );

  const reported = t3Context?.taskId === taskId ? t3Context : null;
  const cachedRun = agentRun?.taskId === taskId ? agentRun : null;
  const activeRun = reported ? reported.run : cachedRun;
  const fallback = activeRun ? { run: activeRun, capabilities: [] } : undefined;
  const t3: TaskCommentsT3Context | undefined = reported ?? fallback;

  return { activeRun, t3, handleT3ContextChange };
}

export function useTaskRunContext(props: TaskDetailPageProps) {
  const { task, agentRun, activeSessions, now } = props;
  const { activeRun, t3, handleT3ContextChange } = useActiveRun(task.id, agentRun);
  const effectiveNow = now ?? new Date();
  const threadUpdatedAt = threadUpdatedAtFor(activeRun, activeSessions ?? []);
  const badge = taskRunBadge({
    run: activeRun,
    threadUpdatedAt,
    taskUpdatedAt: task.updatedAt,
    taskStatus: task.status,
    taskNeedsHuman: task.needsHuman,
    taskPendingApproval: task.pendingApproval,
    now: effectiveNow,
  });

  return {
    activeRun,
    t3,
    handleT3ContextChange,
    now: effectiveNow,
    threadUpdatedAt,
    badge,
    waitingForCode: findWaitingForCode(activeRun, props),
    isWaitingForHuman: activeRun?.state === "waiting_for_approval" || task.needsHuman !== undefined,
  };
}

export type TaskRunContext = ReturnType<typeof useTaskRunContext>;
