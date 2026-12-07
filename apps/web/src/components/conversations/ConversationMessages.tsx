import { Fragment, type ReactNode } from "react";
import { extractProjectT3PlanningContext, type ProjectT3Thread, type T3ThreadMessage, type Task } from "@bitig/core";
import { ProjectT3ContextMessage } from "../projects/ProjectT3ContextMessage";
import { ConversationMessage } from "./ConversationMessage";
import { placeTasksByTurn } from "./conversation-tasks";

export interface ConversationMessagesProps {
  readonly thread: ProjectT3Thread;
  readonly messages: readonly T3ThreadMessage[];
  readonly isLoading: boolean;
  readonly error: string | null;
  /** The T3 link for the full text of truncated replies, when the host provided one. */
  readonly link: string | undefined;
  /** Tasks drafted in this conversation, shown after the turn that created them (#BIT-275). */
  readonly tasks: readonly Task[];
  readonly renderTaskGroup: (tasks: readonly Task[]) => ReactNode;
}

function EmptyConversationMessages({
  isLoading,
  error,
  isWorking,
}: {
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly isWorking: boolean;
}) {
  if (isLoading) {
    return <p className="m-0 text-xs text-ink-3">Loading conversation{"\u2026"}</p>;
  }
  if (error) {
    return (
      <p role="alert" className="m-0 text-xs text-danger">
        {error}
      </p>
    );
  }
  return (
    <p className="m-0 text-xs text-ink-3">
      {isWorking ? "Waiting for the agent to reply\u2026" : "No messages in this conversation yet."}
    </p>
  );
}

/** Messages of one conversation, with the agent-working indicator after the last message (#BIT-272). */
export function ConversationMessages(props: ConversationMessagesProps) {
  const { thread, messages, isLoading, error, link, tasks, renderTaskGroup } = props;
  const isWorking = thread.state === "working";

  if (messages.length === 0) {
    return <EmptyConversationMessages isLoading={isLoading} error={error} isWorking={isWorking} />;
  }

  const firstUserMessage = messages.find((msg) => msg.role === "user");
  const injectedContext = firstUserMessage ? extractProjectT3PlanningContext(firstUserMessage.text) : undefined;
  const placed = placeTasksByTurn(messages, tasks);

  return (
    <div className="flex flex-col gap-3">
      {error && (
        <p role="alert" className="m-0 text-xs text-danger">
          {error} Showing the messages loaded so far.
        </p>
      )}
      <ol aria-label="Messages" className="m-0 flex list-none flex-col gap-3 p-0">
        {injectedContext && <ProjectT3ContextMessage context={injectedContext} />}
        {messages.map((msg) => {
          const drafted = placed.afterPosition.get(msg.position);
          return (
            <Fragment key={msg.position}>
              <ConversationMessage message={msg} link={link} />
              {drafted && <li className="min-w-0">{renderTaskGroup(drafted)}</li>}
            </Fragment>
          );
        })}
        {placed.trailing.length > 0 && <li className="min-w-0">{renderTaskGroup(placed.trailing)}</li>}
      </ol>
      {isWorking && (
        <p role="status" className="m-0 flex items-center gap-2 text-xs text-ink-3">
          <span aria-hidden="true" className="inline-block size-1.5 animate-pulse rounded-full bg-accent" />
          Agent is working{"\u2026"}
        </p>
      )}
    </div>
  );
}
