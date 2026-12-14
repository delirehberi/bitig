import type { ChecklistItem, Project, Task } from "@bitig/core";
import { useOptionalAuth } from "../../../auth/useAuth";
import { useWorkStallsContext } from "../../../domain/work-stalls-context";
import { QueueWaitingNote, StalledNote } from "../StalledStatus";
import { UmbrellaChildrenPanel } from "../UmbrellaChildrenPanel";
import { ActionRow } from "./ActionRow";
import { StaticThread } from "./StaticThread";
import type { ThreadProps } from "./thread";
import { ThreadWithStorage } from "./ThreadWithStorage";
import type { TaskDetailPageProps } from "./types";
import type { MoreMenuState } from "./useMoreMenu";
import type { TaskRunContext } from "./useTaskRunContext";
import { hasCandidateChildren } from "./utils";

function taskCallbacks(task: Task, page: TaskDetailPageProps) {
  const { onNeedsHumanResolve, onNotificationLevelChange } = page;
  return {
    onNeedsHumanResolve:
      task.needsHuman !== undefined && onNeedsHumanResolve
        ? () => {
            onNeedsHumanResolve(task);
          }
        : undefined,
    onNotificationLevelChange: onNotificationLevelChange
      ? (level: Parameters<typeof onNotificationLevelChange>[1]) => onNotificationLevelChange(task, level)
      : undefined,
  };
}

interface MainColumnProps {
  readonly page: TaskDetailPageProps;
  readonly project: Project | undefined;
  readonly code: string;
  readonly run: TaskRunContext;
  readonly menu: MoreMenuState;
  readonly checklist: readonly ChecklistItem[] | undefined;
  readonly onChecklistToggle: ((next: ChecklistItem[]) => void) | undefined;
  readonly needsHumanClearedAt: string | null;
}

function threadProps(
  { page, project, code, run, menu, checklist, onChecklistToggle, needsHumanClearedAt }: MainColumnProps,
  onNotificationLevelChange: ThreadProps["onNotificationLevelChange"],
): ThreadProps {
  const { task } = page;
  return {
    task,
    creatorName: task.createdBy ?? "You",
    checklist,
    onChecklistToggle,
    run,
    needsHumanClearedAt,
    projectNotificationLevel: project?.runNotificationLevel,
    onNotificationLevelChange,
    actionRow: <ActionRow task={task} project={project} code={code} menu={menu} actions={page} />,
  };
}

function TaskStallBanner({ taskId }: { readonly taskId: string }) {
  const auth = useOptionalAuth();
  const canAct = auth?.currentRole !== "viewer";
  const { stallByTaskId, waitingReasonByTaskId, busyStallId, actionError, actOnStall } = useWorkStallsContext();
  const stall = stallByTaskId.get(taskId);
  const waitingReason = waitingReasonByTaskId.get(taskId);
  const showWaiting = waitingReason !== undefined && waitingReason !== stall?.reason;
  if (!stall && !showWaiting) return null;

  return (
    <div className="flex flex-col gap-2 border-b border-rule px-4 py-3">
      {stall && (
        <StalledNote
          stall={stall}
          busy={busyStallId === stall.id}
          canAct={canAct}
          onAction={(stallId, action) => {
            void actOnStall(stallId, action);
          }}
        />
      )}
      {actionError && stall && (
        <p role="alert" className="m-0 text-xs text-danger">
          {actionError}
        </p>
      )}
      {showWaiting && <QueueWaitingNote reason={waitingReason} />}
    </div>
  );
}

export function MainColumn(props: MainColumnProps) {
  const { task, storage, isUmbrella } = props.page;
  const { page, run } = props;
  const callbacks = taskCallbacks(task, page);
  const shared = threadProps(props, callbacks.onNotificationLevelChange);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col md:border-r md:border-rule">
      <TaskStallBanner taskId={task.id} />
      {storage ? (
        <ThreadWithStorage
          key={task.id}
          {...shared}
          storage={storage}
          onNeedsHumanResolve={callbacks.onNeedsHumanResolve}
          childrenPanel={
            <UmbrellaChildrenPanel
              key={`children-${task.id}`}
              task={task}
              isUmbrella={isUmbrella}
              hasCandidateChildren={hasCandidateChildren(page, run.activeRun)}
              className="mb-0"
            />
          }
        />
      ) : (
        <StaticThread {...shared} />
      )}
    </div>
  );
}
