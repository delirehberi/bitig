import { useState, type SyntheticEvent } from "react";
import { Sparkles, X } from "lucide-react";
import {
  PROJECT_KINDS,
  PROJECT_NAME_MAX,
  type Project,
  type ProjectKind,
  type ProjectProposal,
  type ProjectProposalTask,
  type ProjectT3Thread,
} from "@bitig/core";
import { createProjectFromConversation, requestProjectDraft } from "../../services/t3";
import { errorMessage } from "./conversation-model";

const KIND_LABELS: Readonly<Record<ProjectKind, string>> = {
  paid: "Paid",
  hobby: "Hobby",
  open_source: "Open source",
  personal: "Personal",
  internal: "Internal",
};

const FIELD_CLASSES =
  "w-full rounded-md border border-rule bg-paper px-2.5 py-1.5 text-sm text-ink focus-visible:outline-focus disabled:opacity-50";
const LABEL_CLASSES = "text-2xs font-semibold uppercase tracking-wider text-ink-3";

export interface ProjectDraftPanelProps {
  readonly thread: ProjectT3Thread;
  readonly onThreadUpdated: (thread: ProjectT3Thread) => void;
  /** Called once the project and its draft tasks exist and the conversation moved into it. */
  readonly onProjectCreated: (created: { readonly project: Project; readonly thread: ProjectT3Thread }) => void | Promise<void>;
}

interface DraftFormProps {
  readonly proposal: ProjectProposal;
  readonly isBusy: boolean;
  readonly onSubmit: (proposal: ProjectProposal) => void;
  readonly onRedraft: () => void;
}

/** The agent's project draft, editable before a person confirms it (#BIT-277). */
function DraftForm({ proposal, isBusy, onSubmit, onRedraft }: DraftFormProps) {
  const [name, setName] = useState(proposal.name);
  const [key, setKey] = useState(proposal.key ?? "");
  const [kind, setKind] = useState<ProjectKind>(proposal.kind);
  const [description, setDescription] = useState(proposal.description);
  const [tasks, setTasks] = useState<readonly ProjectProposalTask[]>(proposal.tasks);

  function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedKey = key.trim();
    onSubmit({
      name: name.trim(),
      kind,
      description: description.trim(),
      tasks: tasks.filter((task) => task.title.trim() !== ""),
      ...(trimmedKey !== "" ? { key: trimmedKey } : {}),
    });
  }

  function renameTask(index: number, title: string) {
    setTasks((current) => current.map((task, position) => (position === index ? { ...task, title } : task)));
  }

  return (
    <form onSubmit={submit} aria-label="Create project from this conversation" className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem_10rem]">
        <div className="flex flex-col gap-1">
          <label htmlFor="draft-project-name" className={LABEL_CLASSES}>
            Name
          </label>
          <input
            id="draft-project-name"
            value={name}
            maxLength={PROJECT_NAME_MAX}
            required
            disabled={isBusy}
            onChange={(event) => {
              setName(event.target.value);
            }}
            className={FIELD_CLASSES}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="draft-project-key" className={LABEL_CLASSES}>
            Key
          </label>
          <input
            id="draft-project-key"
            value={key}
            disabled={isBusy}
            placeholder="Auto"
            onChange={(event) => {
              setKey(event.target.value);
            }}
            className={`${FIELD_CLASSES} font-mono uppercase`}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="draft-project-kind" className={LABEL_CLASSES}>
            Kind
          </label>
          <select
            id="draft-project-kind"
            value={kind}
            disabled={isBusy}
            onChange={(event) => {
              setKind(event.target.value as ProjectKind);
            }}
            className={FIELD_CLASSES}
          >
            {PROJECT_KINDS.map((option) => (
              <option key={option} value={option}>
                {KIND_LABELS[option]}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="draft-project-description" className={LABEL_CLASSES}>
          Description
        </label>
        <textarea
          id="draft-project-description"
          value={description}
          rows={3}
          disabled={isBusy}
          onChange={(event) => {
            setDescription(event.target.value);
          }}
          className={FIELD_CLASSES}
        />
      </div>

      <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
        <legend className={LABEL_CLASSES}>First tasks (they wait for your approval)</legend>
        {tasks.length === 0 ? (
          <p className="m-0 text-xs text-ink-3">No tasks drafted. You can add them in the project.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {tasks.map((task, index) => (
              <li key={index} className="flex items-center gap-1.5">
                <input
                  aria-label={`Task ${String(index + 1)} title`}
                  value={task.title}
                  disabled={isBusy}
                  onChange={(event) => {
                    renameTask(index, event.target.value);
                  }}
                  className={FIELD_CLASSES}
                />
                <button
                  type="button"
                  aria-label={`Remove task ${String(index + 1)}`}
                  disabled={isBusy}
                  onClick={() => {
                    setTasks((current) => current.filter((_, position) => position !== index));
                  }}
                  className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-3 hover:bg-paper-3 hover:text-ink disabled:opacity-50"
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </fieldset>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          disabled={isBusy || name.trim() === ""}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper hover:bg-accent-ink disabled:opacity-50"
        >
          Create project
        </button>
        <button
          type="button"
          onClick={onRedraft}
          disabled={isBusy}
          className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
        >
          Draft again
        </button>
      </div>
    </form>
  );
}

/**
 * Turns a conversation without a project into one (#BIT-277): asks the agent for a draft, lets a
 * person edit it, then creates the project, its draft tasks, and moves the conversation into it.
 */
export function ProjectDraftPanel({ thread, onThreadUpdated, onProjectCreated }: ProjectDraftPanelProps) {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isDrafting = thread.proposalRequestedAt !== undefined;
  const isAgentBusy = thread.state === "queued" || thread.state === "working";
  const canAsk = !isBusy && !isDrafting && !isAgentBusy && thread.state !== "offline" && thread.archivedAt === undefined;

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
      const created = await createProjectFromConversation(thread.threadId, proposal, thread.hostId);
      await onProjectCreated(created);
    } catch (err: unknown) {
      setError(errorMessage(err, "Could not create the project."));
      setIsBusy(false);
    }
  }

  return (
    <section
      aria-label="Project draft"
      className="flex shrink-0 flex-col gap-3 border-b border-rule bg-paper-2 px-4 py-3 md:px-6"
    >
      {thread.projectProposal ? (
        <DraftForm
          // A new draft from the agent replaces what the person was editing.
          key={thread.updatedAt}
          proposal={thread.projectProposal}
          isBusy={isBusy}
          onSubmit={(proposal) => {
            void create(proposal);
          }}
          onRedraft={() => {
            void askForDraft();
          }}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="m-0 text-xs text-ink-2">
            {isDrafting
              ? "The agent is drafting a project from this conversation…"
              : "Ready to make this a project? The agent drafts a name, key, description and first tasks for you to review."}
          </p>
          <button
            type="button"
            onClick={() => {
              void askForDraft();
            }}
            disabled={!canAsk}
            className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
          >
            <Sparkles size={12} aria-hidden="true" />
            Draft project
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="m-0 text-xs text-danger">
          {error}
        </p>
      )}
    </section>
  );
}
