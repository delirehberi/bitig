import { useState } from "react";
import { ListPlus } from "lucide-react";
import { taskCode, type Project, type ProjectT3Thread, type ProposedTask, type Task } from "@bitig/core";
import { useRunProfiles } from "../../domain/run-profiles";
import { levelLabel } from "../tasks/run-profile-labels";
import { errorMessage } from "./conversation-model";

export interface ConversationTaskProposalProps {
  readonly thread: ProjectT3Thread;
  readonly project: Project;
  /** Existing tasks, to name the ones a proposed task belongs to or waits on. */
  readonly tasks: readonly Task[];
  readonly onCreate: (distilledAt: string) => Promise<unknown>;
}

function ProposedTaskItem({
  task,
  nameOf,
  runLevel,
}: {
  readonly task: ProposedTask;
  readonly nameOf: (id: string) => string;
  readonly runLevel: string | undefined;
}) {
  const facts = [
    task.parentId && `Part of ${nameOf(task.parentId)}`,
    task.dependsOn && `After ${task.dependsOn.map(nameOf).join(", ")}`,
    task.priority && `Priority: ${task.priority}`,
    runLevel && `Run level: ${runLevel}`,
  ].filter(Boolean);
  return (
    <li className="text-xs text-ink">
      <span className="font-semibold">{task.title}</span>
      {task.description && <p className="m-0 whitespace-pre-line text-ink-2">{task.description}</p>}
      {facts.length > 0 && <p className="m-0 text-2xs text-ink-3">{facts.join(" · ")}</p>}
    </li>
  );
}

function ProposedTaskList({
  proposed,
  project,
  tasks,
}: {
  readonly proposed: readonly ProposedTask[];
  readonly project: Project;
  readonly tasks: readonly Task[];
}) {
  const { levels } = useRunProfiles();
  function nameOf(id: string): string {
    const sibling = proposed.find((task) => task.id === id);
    if (sibling) return sibling.title;
    const existing = tasks.find((task) => task.id === id);
    return existing ? (taskCode(existing, project) ?? existing.title) : "another task";
  }
  return (
    <ol aria-label="Proposed tasks" className="m-0 flex max-h-64 flex-col gap-2 overflow-y-auto pl-5">
      {proposed.map((task) => (
        <ProposedTaskItem
          key={task.id}
          task={task}
          nameOf={nameOf}
          runLevel={task.runProfile?.level && levelLabel(levels, task.runProfile.level)}
        />
      ))}
    </ol>
  );
}

function CreateDraftsBar(props: {
  readonly count: number;
  readonly archivesAfter: boolean;
  readonly isCreating: boolean;
  readonly onCreate: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 text-xs text-ink-2">
        {props.count === 1 ? "1 proposed task." : `${String(props.count)} proposed tasks.`} Drafts wait for your
        approval.
        {props.archivesAfter && " The conversation is archived once they are created."}
      </p>
      <button
        type="button"
        onClick={props.onCreate}
        disabled={props.isCreating}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
      >
        <ListPlus size={12} aria-hidden="true" />
        Create drafts
      </button>
    </div>
  );
}

function isAwaitingReview({ taskProposal, distillRequestedAt }: ProjectT3Thread): boolean {
  return taskProposal?.createdAt === undefined && distillRequestedAt === undefined;
}

/** Tasks the agent proposed in its Distill reply, which a person turns into drafts here (#BIT-395). */
export function ConversationTaskProposal({ thread, project, tasks, onCreate }: ConversationTaskProposalProps) {
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { taskProposal, distilledAt } = thread;
  if (!taskProposal || !isAwaitingReview(thread)) return null;
  const proposed = taskProposal.tasks;
  const message = error ?? taskProposal.error;
  if (proposed.length === 0 && !message) return null;

  async function create() {
    if (distilledAt === undefined) return;
    setIsCreating(true);
    setError(null);
    try {
      await onCreate(distilledAt);
    } catch (err: unknown) {
      setError(errorMessage(err, "Could not create the drafts."));
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <section
      aria-label="Task proposal"
      className="flex shrink-0 flex-col gap-2 border-b border-rule bg-paper-2 px-4 py-3 md:px-6"
    >
      {proposed.length > 0 && (
        <>
          <CreateDraftsBar
            count={proposed.length}
            archivesAfter={thread.distillArchiveRequested === true}
            isCreating={isCreating}
            onCreate={() => {
              void create();
            }}
          />
          <ProposedTaskList proposed={proposed} project={project} tasks={tasks} />
        </>
      )}
      {message && (
        <p role="alert" className="m-0 text-xs text-danger">
          {message}
        </p>
      )}
    </section>
  );
}
