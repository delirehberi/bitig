import { Archive, ArchiveRestore, Edit2, FolderKanban, MessagesSquare, Trash2 } from "lucide-react";
import type { Project } from "@bitig/core";
import { Link } from "../../../routing/Link";
import { newConversationHref } from "../../conversations/conversation-model";

const ACTION_BTN =
  "inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink";

function ArchiveRecoverButton({
  project,
  onArchive,
  onRecover,
}: {
  readonly project: Project;
  readonly onArchive: ((project: Project) => void) | undefined;
  readonly onRecover: ((project: Project) => void) | undefined;
}) {
  if (project.archived) {
    if (!onRecover) return null;
    return (
      <button
        type="button"
        onClick={() => {
          onRecover(project);
        }}
        className={ACTION_BTN}
      >
        <ArchiveRestore size={14} aria-hidden="true" />
        Recover
      </button>
    );
  }
  if (!onArchive) return null;
  return (
    <button
      type="button"
      onClick={() => {
        onArchive(project);
      }}
      className={ACTION_BTN}
    >
      <Archive size={14} aria-hidden="true" />
      Archive
    </button>
  );
}

function PrimaryActions({
  project,
  onEdit,
  onSelectTasks,
}: {
  readonly project: Project;
  readonly onEdit: (project: Project) => void;
  readonly onSelectTasks: (projectId: string) => void;
}) {
  return (
    <>
      {!project.archived && (
        <Link href={newConversationHref(project)} className={ACTION_BTN}>
          <MessagesSquare size={14} aria-hidden="true" />
          Discuss
        </Link>
      )}
      <button
        type="button"
        onClick={() => {
          onSelectTasks(project.id);
        }}
        className={ACTION_BTN}
      >
        <FolderKanban size={14} aria-hidden="true" />
        View tasks
      </button>
      <button
        type="button"
        onClick={() => {
          onEdit(project);
        }}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90"
      >
        <Edit2 size={14} aria-hidden="true" />
        Edit
      </button>
    </>
  );
}

export function ProjectDetailActions({
  project,
  onEdit,
  onDelete,
  onSelectTasks,
  onArchive,
  onRecover,
}: {
  readonly project: Project;
  readonly onEdit: (project: Project) => void;
  readonly onDelete: (project: Project) => void;
  readonly onSelectTasks: (projectId: string) => void;
  readonly onArchive: ((project: Project) => void) | undefined;
  readonly onRecover: ((project: Project) => void) | undefined;
}) {
  return (
    <div className="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-rule pt-4">
      <button
        type="button"
        onClick={() => {
          onDelete(project);
        }}
        className="mr-auto inline-flex items-center gap-1.5 rounded-md border border-rule px-3 py-2 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
      >
        <Trash2 size={14} aria-hidden="true" />
        Delete
      </button>
      <ArchiveRecoverButton project={project} onArchive={onArchive} onRecover={onRecover} />
      <PrimaryActions project={project} onEdit={onEdit} onSelectTasks={onSelectTasks} />
    </div>
  );
}
