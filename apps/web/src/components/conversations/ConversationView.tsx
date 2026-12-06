import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import {
  canSwitchT3Model,
  type Project,
  type ProjectT3Thread,
  type T3ModelCapability,
  type T3ModelSelection,
  type T3ThreadMessage,
  type Task,
  type UpdateProjectT3ThreadInput,
} from "@bitig/core";
import { sendProjectT3Message } from "../../services/t3";
import { T3ModelPicker } from "../tasks/T3ModelPicker";
import { ConversationRunLogDrawer } from "../tasks/run-log/RunLogDrawer";
import { ConversationComposer } from "./ConversationComposer";
import { ConversationHeader } from "./ConversationHeader";
import { ConversationMessages } from "./ConversationMessages";
import { ConversationSummary } from "./ConversationSummary";
import { ProjectDraftPanel } from "./ProjectDraftPanel";
import { errorMessage, safeHttpUrl } from "./conversation-model";
import { useConversationMessages } from "./useConversationMessages";

/** States in which the agent is still producing a reply, so a new message would be refused. */
const AGENT_BUSY_STATES: readonly ProjectT3Thread["state"][] = ["queued", "working"];

export interface ConversationViewProps {
  readonly thread: ProjectT3Thread;
  /** Absent for a conversation without a project (#BIT-277). */
  readonly project: Project | undefined;
  /** Tasks drafted in this conversation, and how one turn's drafts are shown. */
  readonly tasks: readonly Task[];
  readonly renderTaskGroup: (tasks: readonly Task[]) => ReactNode;
  readonly capabilities: readonly T3ModelCapability[];
  readonly onThreadUpdated: (thread: ProjectT3Thread) => void;
  readonly onUpdateThread: (patch: UpdateProjectT3ThreadInput) => Promise<ProjectT3Thread>;
  readonly onDistill: ((archive: boolean) => Promise<ProjectT3Thread>) | undefined;
  /** Called when the project drafted from this conversation was created (#BIT-277). */
  readonly onProjectCreated: (created: { readonly project: Project; readonly thread: ProjectT3Thread }) => void | Promise<void>;
  readonly onMessagesChange?: ((threadId: string, messages: readonly T3ThreadMessage[]) => void) | undefined;
  /** Returns to the conversation list on phones, where the list and the conversation are separate screens. */
  readonly onBack: () => void;
  readonly isRailOpen: boolean;
  readonly onToggleRail: () => void;
  readonly onOpenDetails: () => void;
}

/**
 * One conversation: header, scrolling messages, and the composer dock. Keyed by thread by the caller,
 * so switching conversations starts with an empty message list and a fresh draft.
 */
export function ConversationView({
  thread,
  project,
  tasks,
  renderTaskGroup,
  capabilities,
  onThreadUpdated,
  onUpdateThread,
  onDistill,
  onProjectCreated,
  onMessagesChange,
  onBack,
  isRailOpen,
  onToggleRail,
  onOpenDetails,
}: ConversationViewProps) {
  const { messages, isLoading, error: messagesError, reload } = useConversationMessages(thread, onThreadUpdated);
  const [draft, setDraft] = useState("");
  const [selection, setSelection] = useState<T3ModelSelection | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isRunLogOpen, setIsRunLogOpen] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const link = safeHttpUrl(thread.link);
  const isOffline = thread.state === "offline";
  const isAgentBusy = AGENT_BUSY_STATES.includes(thread.state);
  const canSwitch = canSwitchT3Model(thread.state);
  const showPicker = !isOffline && capabilities.length > 0;
  const switchSelection = showPicker && canSwitch ? selection : null;
  const hasStopReason = (thread.state === "failed" || thread.state === "stopped") && Boolean(thread.stopReason);

  useEffect(() => {
    onMessagesChange?.(thread.id, messages);
  }, [thread.id, messages, onMessagesChange]);

  // Keep the newest message in view, like a chat: the message area is the only part that scrolls.
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length, thread.state, tasks.length]);

  async function send() {
    const body = draft.trim();
    if (body === "" || isSending || isOffline || isAgentBusy) return;
    setIsSending(true);
    setSendError(null);
    try {
      const updated = await sendProjectT3Message(
        thread.projectId,
        thread.threadId,
        { body, ...(switchSelection ? { modelSelection: switchSelection } : {}) },
        undefined,
        thread.hostId,
      );
      onThreadUpdated(updated);
      setDraft("");
      setSelection(null);
      reload();
    } catch (err: unknown) {
      setSendError(errorMessage(err, "Could not send your message."));
    } finally {
      setIsSending(false);
    }
  }

  let notice: string | undefined;
  if (isOffline) {
    notice = "This conversation is offline on its T3 host, so it cannot take new messages.";
  } else if (isAgentBusy) {
    notice = "The agent is replying. You can send your next message when it finishes.";
  } else if (showPicker && !canSwitch) {
    notice = "The model can change once the agent waits for you or its turn ends.";
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ConversationHeader
        thread={thread}
        project={project}
        link={link}
        isRailOpen={isRailOpen}
        onToggleRail={onToggleRail}
        onOpenDetails={onOpenDetails}
        isRunLogOpen={isRunLogOpen}
        onOpenRunLog={() => {
          setIsRunLogOpen(true);
        }}
        onUpdateThread={onUpdateThread}
        onDistill={onDistill}
        onBack={onBack}
      />

      {isRunLogOpen && (
        <ConversationRunLogDrawer
          thread={thread}
          onClose={() => {
            setIsRunLogOpen(false);
          }}
        />
      )}

      <ConversationSummary thread={thread} />

      {thread.projectId === undefined && (
        <ProjectDraftPanel thread={thread} onThreadUpdated={onThreadUpdated} onProjectCreated={onProjectCreated} />
      )}

      {hasStopReason && (
        <div
          data-testid="conversation-stop-reason"
          className="flex shrink-0 items-start gap-2 border-b border-danger/30 bg-danger-soft px-4 py-2 text-xs text-danger md:px-6"
        >
          <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{thread.stopReason}</span>
        </div>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <ConversationMessages
          thread={thread}
          messages={messages}
          isLoading={isLoading}
          error={messagesError}
          link={link}
          tasks={tasks}
          renderTaskGroup={renderTaskGroup}
        />
      </div>

      <ConversationComposer
        id={`conversation-reply-${thread.id}`}
        label={`Message for ${thread.title}`}
        placeholder="Send the agent a follow-up…"
        value={draft}
        onChange={setDraft}
        onSubmit={() => {
          void send();
        }}
        submitLabel="Send"
        isSubmitting={isSending}
        submitDisabled={draft.trim() === "" || isOffline || isAgentBusy}
        error={sendError}
        notice={notice}
        toolbar={
          showPicker ? (
            <T3ModelPicker
              idSuffix={`conversation-${thread.id}`}
              keepLabel={`Keep current model (${thread.model ?? "default model"})`}
              capabilities={capabilities}
              value={switchSelection}
              onChange={setSelection}
              disabled={isSending || !canSwitch}
            />
          ) : undefined
        }
      />
    </div>
  );
}
