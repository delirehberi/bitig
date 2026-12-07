import type {
  AgentRun,
  DependencyLinks,
  Project,
  RunNotificationLevel,
  StorageProvider,
  T3ModelCapability,
  Task,
} from "@bitig/core";
import { ApprovalNote } from "../Approval";
import { NeedsHumanNote } from "../NeedsHuman";
import { TaskT3Section } from "../TaskT3Section";
import { UmbrellaChildrenPanel } from "../UmbrellaChildrenPanel";
import { hasUnfinishedDependencies } from "./helpers";

interface ModalStatusNotesProps {
  readonly task: Task;
  readonly onApprove: ((task: Task) => void) | undefined;
  readonly onDelete: (task: Task) => void;
  readonly onNeedsHumanResolve: ((task: Task) => void) | undefined;
}

export function ModalStatusNotes({
  task,
  onApprove,
  onDelete,
  onNeedsHumanResolve,
}: ModalStatusNotesProps) {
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
  readonly onT3ContextChange: (context: {
    run: AgentRun | null;
    capabilities: T3ModelCapability[];
  }) => void;
  readonly onNotificationLevelChange:
    | ((task: Task, level: RunNotificationLevel | null) => unknown)
    | undefined;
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
          onNotificationLevelChange
            ? (level) => onNotificationLevelChange(task, level)
            : undefined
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
