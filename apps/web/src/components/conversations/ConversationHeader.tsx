import { AlertTriangle, ArrowLeft } from "lucide-react";
import type { Project, ProjectT3Thread, UpdateProjectT3ThreadInput } from "@bitig/core";
import { formatTimeAgo } from "../../domain/time-ago";
import { ConversationHeaderActions, type ConversationHeaderActionsProps } from "./ConversationHeaderActions";
import { ConversationTitle } from "./ConversationTitle";
import { useThreadManagement } from "./useThreadManagement";

export interface ConversationHeaderProps extends Omit<ConversationHeaderActionsProps, "management"> {
  /** Absent for a conversation without a project (#BIT-277). */
  readonly project: Project | undefined;
  readonly onUpdateThread: (patch: UpdateProjectT3ThreadInput) => Promise<ProjectT3Thread>;
  /** Returns to the conversation list on phones, where the list and the conversation are separate screens. */
  readonly onBack: () => void;
}

/** Title bar of the open conversation (#BIT-272, #BIT-273). */
export function ConversationHeader({ project, onUpdateThread, onBack, ...actions }: ConversationHeaderProps) {
  const { thread } = actions;
  const management = useThreadManagement(onUpdateThread);
  const isArchived = Boolean(thread.archivedAt);

  return (
    <>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-rule bg-paper px-4 py-3 md:px-6">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to conversations"
            className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-2 hover:bg-paper-3 md:hidden"
          >
            <ArrowLeft size={16} aria-hidden="true" />
          </button>
          <div className="flex min-w-0 flex-col">
            <ConversationTitle thread={thread} management={management} />
            <div className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-3">
              <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2">
                {project ? (project.key ?? project.name) : "No project"}
              </span>
              {isArchived && (
                <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 text-ink-3">
                  Archived
                </span>
              )}
              <span>
                started <time dateTime={thread.startedAt}>{formatTimeAgo(thread.startedAt)}</time>
              </span>
            </div>
          </div>
        </div>
        <ConversationHeaderActions {...actions} management={management} />
      </header>

      {management.error && (
        <div
          role="alert"
          className="flex shrink-0 items-start gap-2 border-b border-danger/30 bg-danger-soft px-4 py-2 text-xs text-danger md:px-6"
        >
          <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{management.error}</span>
        </div>
      )}
    </>
  );
}
