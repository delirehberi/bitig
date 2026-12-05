import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, ExternalLink, Info, PanelRightClose, PanelRightOpen } from "lucide-react";
import {
  canSwitchT3Model,
  type Project,
  type ProjectT3Thread,
  type T3ModelCapability,
  type T3ModelSelection,
} from "@bitig/core";
import { formatTimeAgo } from "../../domain/time-ago";
import { sendProjectT3Message } from "../../services/t3";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";
import { T3ModelPicker } from "../tasks/T3ModelPicker";
import { ConversationComposer } from "./ConversationComposer";
import { ConversationMessages } from "./ConversationMessages";
import { errorMessage, safeHttpUrl } from "./conversation-model";
import { useConversationMessages } from "./useConversationMessages";

const ICON_SIZE = 12;
/** States in which the agent is still producing a reply, so a new message would be refused. */
const AGENT_BUSY_STATES: readonly ProjectT3Thread["state"][] = ["queued", "working"];

export interface ConversationViewProps {
  readonly thread: ProjectT3Thread;
  readonly project: Project;
  readonly capabilities: readonly T3ModelCapability[];
  readonly onThreadUpdated: (thread: ProjectT3Thread) => void;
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
  capabilities,
  onThreadUpdated,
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
  const scrollRef = useRef<HTMLDivElement>(null);

  const link = safeHttpUrl(thread.link);
  const isOffline = thread.state === "offline";
  const isAgentBusy = AGENT_BUSY_STATES.includes(thread.state);
  const canSwitch = canSwitchT3Model(thread.state);
  const showPicker = !isOffline && capabilities.length > 0;
  const switchSelection = showPicker && canSwitch ? selection : null;
  const hasStopReason = (thread.state === "failed" || thread.state === "stopped") && Boolean(thread.stopReason);

  // Keep the newest message in view, like a chat: the message area is the only part that scrolls.
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length, thread.state]);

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
            <h2 className="m-0 truncate font-display text-sm font-bold text-ink" title={thread.title}>
              {thread.title}
            </h2>
            <div className="flex flex-wrap items-center gap-1.5 text-2xs text-ink-3">
              <span className="rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-ink-2">
                {project.key ?? project.name}
              </span>
              <span>
                started <time dateTime={thread.startedAt}>{formatTimeAgo(thread.startedAt)}</time>
              </span>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid="conversation-state"
            className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-2xs font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
          >
            {STATE_LABELS[thread.state]}
            {thread.model ? ` · ${thread.model}` : ""}
          </span>
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper px-2 py-0.5 text-2xs font-medium text-accent-ink hover:bg-paper-3"
            >
              Open in T3
              <ExternalLink size={ICON_SIZE} aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            onClick={onOpenDetails}
            aria-label="Show conversation details"
            className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 md:hidden"
          >
            <Info size={ICON_SIZE} aria-hidden="true" />
            Details
          </button>
          <button
            type="button"
            onClick={onToggleRail}
            aria-expanded={isRailOpen}
            aria-label={isRailOpen ? "Hide details panel" : "Show details panel"}
            className="hidden items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 md:inline-flex"
          >
            {isRailOpen ? <PanelRightClose size={ICON_SIZE} aria-hidden="true" /> : <PanelRightOpen size={ICON_SIZE} aria-hidden="true" />}
            {isRailOpen ? "Hide details" : "Details"}
          </button>
        </div>
      </header>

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
