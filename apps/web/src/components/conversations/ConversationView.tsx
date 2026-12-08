import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import {
  canSwitchT3Model,
  T3_PERMISSION_SEND_WARNING,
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
import { needsAnswerInT3, useConversationMessages } from "./useConversationMessages";
import { ConversationPendingRequest } from "./ConversationPendingRequest";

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
  /** Tasks proposed by the last Distill, waiting to be created as drafts (#BIT-395). */
  readonly taskProposal?: ReactNode;
  /** Called when the project drafted from this conversation was created (#BIT-277). */
  readonly onProjectCreated: (created: {
    readonly project: Project;
    readonly thread: ProjectT3Thread;
  }) => void | Promise<void>;
  readonly onMessagesChange?: ((threadId: string, messages: readonly T3ThreadMessage[]) => void) | undefined;
  /** Returns to the conversation list on phones, where the list and the conversation are separate screens. */
  readonly onBack: () => void;
  readonly isRailOpen: boolean;
  readonly onToggleRail: () => void;
  readonly onOpenDetails: () => void;
}

function composerNotice(options: {
  readonly isOffline: boolean;
  readonly isAgentBusy: boolean;
  readonly showPicker: boolean;
  readonly canSwitch: boolean;
}): string | undefined {
  if (options.isOffline) {
    return "This conversation is offline on its T3 host, so it cannot take new messages.";
  }
  if (options.isAgentBusy) {
    return "The agent is replying. You can send your next message when it finishes.";
  }
  if (options.showPicker && !options.canSwitch) {
    return "The model can change once the agent waits for you or its turn ends.";
  }
  return undefined;
}

function hasThreadStopReason(thread: ProjectT3Thread): boolean {
  return (thread.state === "failed" || thread.state === "stopped") && Boolean(thread.stopReason);
}

interface ConversationReplyDockProps {
  readonly hasPermissionRequest: boolean;
  readonly thread: ProjectT3Thread;
  readonly capabilities: readonly T3ModelCapability[];
  readonly onThreadUpdated: (thread: ProjectT3Thread) => void;
  readonly onSent: () => void;
}

function useReplyState(props: ConversationReplyDockProps) {
  const { thread, capabilities, onThreadUpdated, onSent } = props;
  const [draft, setDraft] = useState("");
  const [selection, setSelection] = useState<T3ModelSelection | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);

  const isOffline = thread.state === "offline";
  const isAgentBusy = AGENT_BUSY_STATES.includes(thread.state);
  const canSwitch = canSwitchT3Model(thread.state);
  const showPicker = !isOffline && capabilities.length > 0;
  const switchSelection = showPicker && canSwitch ? selection : null;

  async function send() {
    const body = draft.trim();
    if (body === "" || isSending || isOffline || isAgentBusy) return;
    if (props.hasPermissionRequest && !window.confirm(T3_PERMISSION_SEND_WARNING)) return;
    setIsSending(true);
    setSendError(null);
    try {
      const input = switchSelection ? { body, modelSelection: switchSelection } : { body };
      onThreadUpdated(await sendProjectT3Message(thread.projectId, thread.threadId, input, { hostId: thread.hostId }));
      setDraft("");
      setSelection(null);
      onSent();
    } catch (err: unknown) {
      setSendError(errorMessage(err, "Could not send your message."));
    } finally {
      setIsSending(false);
    }
  }

  return {
    draft,
    setDraft,
    setSelection,
    isSending,
    sendError,
    isOffline,
    isAgentBusy,
    canSwitch,
    showPicker,
    switchSelection,
    send,
  };
}

function ConversationReplyDock(props: ConversationReplyDockProps) {
  const state = useReplyState(props);
  const { thread, capabilities } = props;

  return (
    <ConversationComposer
      id={`conversation-reply-${thread.id}`}
      label={`Message for ${thread.title}`}
      placeholder="Send the agent a follow-up\u2026"
      value={state.draft}
      onChange={state.setDraft}
      onSubmit={() => {
        void state.send();
      }}
      submitLabel="Send"
      isSubmitting={state.isSending}
      submitDisabled={state.draft.trim() === "" || state.isOffline || state.isAgentBusy}
      error={state.sendError}
      notice={composerNotice(state)}
      toolbar={
        state.showPicker ? (
          <T3ModelPicker
            idSuffix={`conversation-${thread.id}`}
            keepLabel={`Keep current model (${thread.model ?? "default model"})`}
            capabilities={capabilities}
            value={state.switchSelection}
            onChange={state.setSelection}
            disabled={state.isSending || !state.canSwitch}
          />
        ) : undefined
      }
    />
  );
}

function StopReasonBanner({ reason }: { readonly reason: string | undefined }) {
  return (
    <div
      data-testid="conversation-stop-reason"
      className="flex shrink-0 items-start gap-2 border-b border-danger/30 bg-danger-soft px-4 py-2 text-xs text-danger md:px-6"
    >
      <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
      <span>{reason}</span>
    </div>
  );
}

function ConversationTopBanners(props: {
  readonly thread: ProjectT3Thread;
  readonly isRunLogOpen: boolean;
  readonly onCloseRunLog: () => void;
  readonly onThreadUpdated: (thread: ProjectT3Thread) => void;
  readonly onProjectCreated: ConversationViewProps["onProjectCreated"];
}) {
  const { thread } = props;
  return (
    <>
      {props.isRunLogOpen && <ConversationRunLogDrawer thread={thread} onClose={props.onCloseRunLog} />}
      <ConversationSummary thread={thread} />
      {thread.projectId === undefined && (
        <ProjectDraftPanel
          thread={thread}
          onThreadUpdated={props.onThreadUpdated}
          onProjectCreated={props.onProjectCreated}
        />
      )}
      {hasThreadStopReason(thread) && <StopReasonBanner reason={thread.stopReason} />}
    </>
  );
}

function useConversationScrollSync(
  thread: ConversationViewProps["thread"],
  messages: ReturnType<typeof useConversationMessages>["messages"],
  taskCount: number,
  onMessagesChange: ConversationViewProps["onMessagesChange"],
) {
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onMessagesChange?.(thread.id, messages);
  }, [thread.id, messages, onMessagesChange]);
  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [messages.length, thread.state, taskCount]);
  return scrollRef;
}

function ConversationHeaderAndBanners({
  props,
  link,
  isRunLogOpen,
  setIsRunLogOpen,
}: {
  readonly props: ConversationViewProps;
  readonly link: string | undefined;
  readonly isRunLogOpen: boolean;
  readonly setIsRunLogOpen: (open: boolean) => void;
}) {
  return (
    <>
      <ConversationHeader
        thread={props.thread}
        project={props.project}
        link={link}
        isRailOpen={props.isRailOpen}
        onToggleRail={props.onToggleRail}
        onOpenDetails={props.onOpenDetails}
        isRunLogOpen={isRunLogOpen}
        onOpenRunLog={() => {
          setIsRunLogOpen(true);
        }}
        onUpdateThread={props.onUpdateThread}
        onDistill={props.onDistill}
        onBack={props.onBack}
      />
      <ConversationTopBanners
        thread={props.thread}
        isRunLogOpen={isRunLogOpen}
        onCloseRunLog={() => {
          setIsRunLogOpen(false);
        }}
        onThreadUpdated={props.onThreadUpdated}
        onProjectCreated={props.onProjectCreated}
      />
      {props.taskProposal}
    </>
  );
}

/**
 * One conversation: header, scrolling messages, and the composer dock. Keyed by thread by the caller,
 * so switching conversations starts with an empty message list and a fresh draft.
 */
export function ConversationView(props: ConversationViewProps) {
  const { thread, onThreadUpdated, onMessagesChange } = props;
  const {
    messages,
    isLoading,
    error: messagesError,
    reload,
    request,
  } = useConversationMessages(thread, onThreadUpdated);
  const [isRunLogOpen, setIsRunLogOpen] = useState(false);
  const scrollRef = useConversationScrollSync(thread, messages, props.tasks.length, onMessagesChange);
  const link = safeHttpUrl(thread.link);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ConversationHeaderAndBanners
        props={props}
        link={link}
        isRunLogOpen={isRunLogOpen}
        setIsRunLogOpen={setIsRunLogOpen}
      />
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <ConversationMessages
          thread={thread}
          messages={messages}
          isLoading={isLoading}
          error={messagesError}
          link={link}
          tasks={props.tasks}
          renderTaskGroup={props.renderTaskGroup}
        />
        <ConversationPendingRequest thread={thread} request={request} onUpdated={onThreadUpdated} reload={reload} />
      </div>
      <ConversationReplyDock
        hasPermissionRequest={needsAnswerInT3(thread, request)}
        thread={thread}
        capabilities={props.capabilities}
        onThreadUpdated={onThreadUpdated}
        onSent={reload}
      />
    </div>
  );
}
