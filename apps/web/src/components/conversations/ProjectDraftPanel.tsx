import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { Project, ProjectProposal, ProjectT3Thread } from "@bitig/core";
import { createProjectFromConversation, requestProjectDraft } from "../../services/t3";
import { errorMessage } from "./conversation-model";
import { ProjectDraftForm } from "./ProjectDraftForm";

export interface ProjectDraftPanelProps {
  readonly thread: ProjectT3Thread;
  readonly onThreadUpdated: (thread: ProjectT3Thread) => void;
  /** Called once the project and its draft tasks exist and the conversation moved into it. */
  readonly onProjectCreated: (created: {
    readonly project: Project;
    readonly thread: ProjectT3Thread;
  }) => void | Promise<void>;
}

function canRequestDraft(thread: ProjectT3Thread, isBusy: boolean): boolean {
  if (isBusy || thread.proposalRequestedAt !== undefined || thread.archivedAt !== undefined) {
    return false;
  }
  return thread.state !== "queued" && thread.state !== "working" && thread.state !== "offline";
}

function DraftPromptBar({
  isDrafting,
  canAsk,
  onAsk,
}: {
  readonly isDrafting: boolean;
  readonly canAsk: boolean;
  readonly onAsk: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="m-0 text-xs text-ink-2">
        {isDrafting
          ? "The agent is drafting a project from this conversation\u2026"
          : "Ready to make this a project? The agent drafts a name, key, description and first tasks for you to review."}
      </p>
      <button
        type="button"
        onClick={onAsk}
        disabled={!canAsk}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
      >
        <Sparkles size={12} aria-hidden="true" />
        Draft project
      </button>
    </div>
  );
}

function useProjectDraftActions({ thread, onThreadUpdated, onProjectCreated }: ProjectDraftPanelProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function askForDraft() {
    setIsBusy(true);
    setError(null);
    try {
      onThreadUpdated(await requestProjectDraft(thread.threadId, thread.hostId));
    } catch (err: unknown) {
      setError(errorMessage(err, "Could not ask for a project draft."));
    } finally {
      setIsBusy(false);
    }
  }

  async function create(proposal: ProjectProposal) {
    setIsBusy(true);
    setError(null);
    try {
      await onProjectCreated(await createProjectFromConversation(thread.threadId, proposal, thread.hostId));
    } catch (err: unknown) {
      setError(errorMessage(err, "Could not create the project."));
      setIsBusy(false);
    }
  }

  return { isBusy, error, askForDraft, create };
}

/**
 * Turns a conversation without a project into one (#BIT-277): asks the agent for a draft, lets a
 * person edit it, then creates the project, its draft tasks, and moves the conversation into it.
 */
export function ProjectDraftPanel(props: ProjectDraftPanelProps) {
  const { thread } = props;
  const actions = useProjectDraftActions(props);

  return (
    <section
      aria-label="Project draft"
      className="flex shrink-0 flex-col gap-3 border-b border-rule bg-paper-2 px-4 py-3 md:px-6"
    >
      {thread.projectProposal ? (
        <ProjectDraftForm
          key={thread.updatedAt}
          proposal={thread.projectProposal}
          isBusy={actions.isBusy}
          onSubmit={(proposal) => {
            void actions.create(proposal);
          }}
          onRedraft={() => {
            void actions.askForDraft();
          }}
        />
      ) : (
        <DraftPromptBar
          isDrafting={thread.proposalRequestedAt !== undefined}
          canAsk={canRequestDraft(thread, actions.isBusy)}
          onAsk={() => {
            void actions.askForDraft();
          }}
        />
      )}
      {actions.error && (
        <p role="alert" className="m-0 text-xs text-danger">
          {actions.error}
        </p>
      )}
    </section>
  );
}
