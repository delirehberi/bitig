import type { ReactNode } from "react";
import { Archive, CheckCircle2, Edit2, MessagesSquare, ShieldCheck, Trash2 } from "lucide-react";
import type { Project, Task, TaskStatus } from "@bitig/core";
import { Link } from "../../../routing/Link";
import { newConversationHref, saveConversationTaskSeed } from "../../conversations/conversation-model";
import { MoreMenu } from "./MoreMenu";
import type { TaskDetailPageProps } from "./types";
import type { MoreMenuState } from "./useMoreMenu";
import { isClosedStatus } from "./utils";

const SECONDARY_BUTTON_CLASS =
  "inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink focus-visible:outline-focus";

export type TaskActions = Pick<
  TaskDetailPageProps,
  "onStatusChange" | "onComplete" | "onEdit" | "onArchive" | "onMoveToBacklog" | "onDelete" | "onApprove"
>;

function StatusSelect({
  task,
  onStatusChange,
}: {
  readonly task: Task;
  readonly onStatusChange: TaskActions["onStatusChange"];
}) {
  return (
    <select
      aria-label="Change status"
      value={task.status}
      onChange={(e) => {
        onStatusChange(task, e.target.value as TaskStatus);
      }}
      className="rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 text-xs font-semibold text-ink focus-visible:outline-focus"
    >
      <option value="todo">To Do</option>
      <option value="in_progress">In Progress</option>
      <option value="done">Done</option>
      <option value="archived">Archived</option>
    </select>
  );
}

function SecondaryButton({
  icon,
  label,
  onClick,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button type="button" onClick={onClick} className={SECONDARY_BUTTON_CLASS}>
      {icon}
      {label}
    </button>
  );
}

function ApprovalButtons({ task, actions }: { readonly task: Task; readonly actions: TaskActions }) {
  const { onApprove, onDelete } = actions;
  return (
    <>
      {onApprove && (
        <button
          type="button"
          onClick={() => {
            onApprove(task);
          }}
          className="inline-flex items-center gap-1.5 rounded-md border border-ok/30 bg-ok-soft px-3 py-1.5 text-xs font-semibold text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus"
        >
          <ShieldCheck size={14} aria-hidden="true" />
          Approve
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          onDelete(task);
        }}
        className="inline-flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-3 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-paper-2 focus-visible:outline-focus"
      >
        <Trash2 size={14} aria-hidden="true" />
        Reject
      </button>
    </>
  );
}

function DiscussLink({
  task,
  project,
  code,
}: {
  readonly task: Task;
  readonly project: Project;
  readonly code: string;
}) {
  return (
    <Link
      href={newConversationHref(project, code)}
      onClick={() => {
        saveConversationTaskSeed({
          code,
          title: task.title,
          description: task.description,
          status: task.status,
        });
      }}
      className={SECONDARY_BUTTON_CLASS}
    >
      <MessagesSquare size={14} aria-hidden="true" />
      Discuss this task
    </Link>
  );
}

function CompleteButton({
  task,
  onComplete,
}: {
  readonly task: Task;
  readonly onComplete: TaskActions["onComplete"];
}) {
  if (isClosedStatus(task.status)) return null;
  return (
    <SecondaryButton
      icon={<CheckCircle2 size={14} aria-hidden="true" />}
      label="Complete"
      onClick={() => {
        onComplete(task);
      }}
    />
  );
}

export function ActionRow({
  task,
  project,
  code,
  menu,
  actions,
}: {
  readonly task: Task;
  readonly project: Project | undefined;
  readonly code: string;
  readonly menu: MoreMenuState;
  readonly actions: TaskActions;
}) {
  const { onStatusChange, onComplete, onEdit, onArchive } = actions;
  return (
    <div
      data-testid="task-action-row"
      className="flex flex-wrap items-center gap-1.5 py-2.5"
    >
      <StatusSelect task={task} onStatusChange={onStatusChange} />

      {task.pendingApproval === true && <ApprovalButtons task={task} actions={actions} />}

      <CompleteButton task={task} onComplete={onComplete} />

      {project && !project.archived && <DiscussLink task={task} project={project} code={code} />}

      <SecondaryButton
          icon={<Edit2 size={14} aria-hidden="true" />}
          label="Edit"
          onClick={() => {
            onEdit(task);
          }}
        />

      {task.status !== "archived" && onArchive && (
        <SecondaryButton
          icon={<Archive size={14} aria-hidden="true" />}
          label="Archive"
          onClick={() => {
            onArchive(task);
          }}
        />
      )}

      <span className="flex-1" />

      <MoreMenu task={task} menu={menu} actions={actions} />
    </div>
  );
}
