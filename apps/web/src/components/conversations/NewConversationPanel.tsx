import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import {
  DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY,
  type Project,
  type ProjectT3Thread,
  type T3ModelSelection,
} from "@bitig/core";
import { startProjectT3Thread } from "../../services/t3";
import { T3ModelPicker } from "../tasks/T3ModelPicker";
import { ConversationComposer } from "./ConversationComposer";
import { errorMessage } from "./conversation-model";
import { useT3Capabilities } from "./useT3Capabilities";

export interface NewConversationPanelProps {
  readonly projects: readonly Project[];
  /** The project the route names; the first project is used when the route names none. */
  readonly defaultProjectId: string | undefined;
  readonly readyProjectIds: ReadonlySet<string>;
  readonly onCreated: (thread: ProjectT3Thread) => void;
  readonly onBack: () => void;
}

/**
 * Starts a planning conversation: the person picks a project and model, then types the first message.
 * The T3 thread is created in planning mode (#BIT-270) and the caller opens it (#BIT-272).
 */
export function NewConversationPanel({
  projects,
  defaultProjectId,
  readyProjectIds,
  onCreated,
  onBack,
}: NewConversationPanelProps) {
  const [chosenProjectId, setChosenProjectId] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [selection, setSelection] = useState<T3ModelSelection | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const projectId = chosenProjectId ?? defaultProjectId ?? projects[0]?.id;
  const project = projects.find((item) => item.id === projectId);
  const isReady = project !== undefined && readyProjectIds.has(project.id);
  const capabilities = useT3Capabilities(isReady ? projectId : undefined);

  async function start() {
    const prompt = draft.trim();
    if (prompt === "" || isSending || !project || !isReady) return;
    setIsSending(true);
    setError(null);
    try {
      const thread = await startProjectT3Thread(project.id, {
        prompt,
        mode: "planning",
        workspaceStrategy: DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY,
        ...(selection ? { modelSelection: selection } : {}),
      });
      onCreated(thread);
    } catch (err: unknown) {
      setError(errorMessage(err, "Could not start the conversation."));
    } finally {
      setIsSending(false);
    }
  }

  let notice: string | undefined;
  if (project && !isReady) {
    notice = `Map "${project.name}" to a T3 project in Settings to start a conversation.`;
  } else if (projects.length === 0) {
    notice = "Create a project first, then start a conversation about it.";
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-rule bg-paper px-4 py-3 md:px-6">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-2 hover:bg-paper-3 md:hidden"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <h2 className="m-0 font-display text-sm font-bold text-ink">New planning conversation</h2>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <p className="m-0 max-w-prose text-sm text-ink-2">
          The agent reads the project and helps you plan it. It does not edit files, and any tasks it drafts wait for your
          approval in Bitig.
        </p>
      </div>

      <ConversationComposer
        id="new-conversation-message"
        label="First message of the new conversation"
        placeholder="What would you like to plan? e.g. outline the next milestone…"
        value={draft}
        onChange={setDraft}
        onSubmit={() => {
          void start();
        }}
        submitLabel="Start conversation"
        isSubmitting={isSending}
        submitDisabled={draft.trim() === "" || !project || !isReady}
        error={error}
        notice={notice}
        leading={
          <div className="flex flex-col gap-1">
            <label htmlFor="new-conversation-project" className="text-2xs font-semibold uppercase tracking-wider text-ink-3">
              Project
            </label>
            <select
              id="new-conversation-project"
              value={projectId ?? ""}
              disabled={isSending || projects.length === 0}
              onChange={(event) => {
                setChosenProjectId(event.target.value);
                setSelection(null);
              }}
              className="w-full max-w-sm rounded-md border border-rule bg-paper px-2.5 py-1.5 text-sm text-ink focus-visible:outline-focus"
            >
              {projects.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.key ? `${item.key} · ${item.name}` : item.name}
                </option>
              ))}
            </select>
          </div>
        }
        toolbar={
          isReady && capabilities.length > 0 ? (
            <T3ModelPicker
              idSuffix="new-conversation"
              label="Model"
              keepLabel="Default T3 model"
              capabilities={capabilities}
              value={selection}
              onChange={setSelection}
              disabled={isSending}
            />
          ) : undefined
        }
      />
    </div>
  );
}
