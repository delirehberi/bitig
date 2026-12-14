import type {
  AgentRun,
  DependencyLinks,
  Project,
  RunNotificationLevel,
  StorageProvider,
  T3ModelCapability,
  Task,
} from "@bitig/core";
import { useOptionalAuth } from "../../../auth/useAuth";
import { useWorkStallsContext } from "../../../domain/work-stalls-context";
import { ApprovalNote } from "../Approval";
import { NeedsHumanNote } from "../NeedsHuman";
import { QueueWaitingNote, StalledNote } from "../StalledStatus";
import { TaskT3Section } from "../TaskT3Section";
import { UmbrellaChildrenPanel } from "../UmbrellaChildrenPanel";
import { hasUnfinishedDependencies } from "./helpers";

interface ModalStatusNotesProps {
  readonly task: Task;
  readonly onApprove: ((task: Task) => void) | undefined;
  readonly onDelete: (task: Task) => void;
  readonly onNeedsHumanResolve: ((task: Task) => void) | undefined;
}

function ModalStallNotes({ taskId }: { readonly taskId: string }) {
  const auth = useOptionalAuth();
  const canAct = auth?.currentRole !== "viewer";
  const { stallByTaskId, waitingReasonByTaskId, busyStallId, actOnStall } = useWorkStallsContext();
  const stall = stallByTaskId.get(taskId);
  const waitingReason = waitingReasonByTaskId.get(taskId);
  const showWaiting = waitingReason !== undefined && waitingReason !== stall?.reason;

  return (
    <>
      {stall && (
        <div className="mb-5">
          <StalledNote
            stall={stall}
            busy={busyStallId === stall.id}
            canAct={canAct}
            onAction={(stallId, action) => {
              void actOnStall(stallId, action);
            }}
          />
        </div>
      )}
      {showWaiting && (
        <div className="mb-5">
          <QueueWaitingNote reason={waitingReason} />
        </div>
      )}
    </>
  );
}

export function ModalStatusNotes({ task, onApprove, onDelete, onNeedsHumanResolve }: ModalStatusNotesProps) {
  return (
    <>
      {task.pendingApproval === true && (
        <div className="mb-5">
          <ApprovalNote
            pending
            onApprove={
              onApprove
                ? () => {
                    onApprove(task);
                  }
                : undefined
            }
            onReject={() => {
              onDelete(task);
            }}
          />
        </div>
      )}

      {task.needsHuman !== undefined && (
        <div className="mb-5">
          <NeedsHumanNote
            reason={task.needsHuman}
            onResolve={
              onNeedsHumanResolve
                ? () => {
                    onNeedsHumanResolve(task);
                  }
                : undefined
            }
          />
        </div>
      )}

      <ModalStallNotes taskId={task.id} />
    </>
  );
}

interface ModalRunAndUmbrellaSectionProps {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly projects: Project[];
  readonly storage: StorageProvider;
  readonly agentRun: AgentRun | null | undefined;
  readonly dependencies: DependencyLinks | undefined;
  readonly isUmbrella: boolean | undefined;
  readonly hasCandidateChildren: boolean;
  readonly onT3ContextChange: (context: { run: AgentRun | null; capabilities: T3ModelCapability[] }) => void;
  readonly onNotificationLevelChange: ((task: Task, level: RunNotificationLevel | null) => unknown) | undefined;
}

export function ModalRunAndUmbrellaSection({
  task,
  project,
  projects,
  storage,
  agentRun,
  dependencies,
  isUmbrella,
  hasCandidateChildren,
  onT3ContextChange,
  onNotificationLevelChange,
}: ModalRunAndUmbrellaSectionProps) {
  return (
    <>
      <TaskT3Section
        key={`t3-${task.id}`}
        task={task}
        project={project}
        projects={projects}
        storage={storage}
        initialRun={agentRun}
        hasUnfinishedDependencies={hasUnfinishedDependencies(dependencies)}
        onT3ContextChange={onT3ContextChange}
        onNotificationLevelChange={
          onNotificationLevelChange ? (level) => onNotificationLevelChange(task, level) : undefined
        }
      />
      <UmbrellaChildrenPanel
        key={`children-${task.id}`}
        task={task}
        isUmbrella={isUmbrella}
        hasCandidateChildren={hasCandidateChildren}
      />
    </>
  );
}
