import { extractProjectT3PlanningContext, stripProjectT3PromptHeader, type ProjectT3Thread, type T3ThreadMessage } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Markdown } from "../Markdown";
import { ProjectT3ContextMessage } from "../projects/ProjectT3ContextMessage";

export interface ConversationMessagesProps {
  readonly thread: ProjectT3Thread;
  readonly messages: readonly T3ThreadMessage[];
  readonly isLoading: boolean;
  readonly error: string | null;
  /** The T3 link for the full text of truncated replies, when the host provided one. */
  readonly link: string | undefined;
}

/** Messages of one conversation, with the agent-working indicator after the last message (#BIT-272). */
export function ConversationMessages({ thread, messages, isLoading, error, link }: ConversationMessagesProps) {
  const isWorking = thread.state === "working";
  const firstUserMessage = messages.find((msg) => msg.role === "user");
  const injectedContext = firstUserMessage ? extractProjectT3PlanningContext(firstUserMessage.text) : undefined;

  if (isLoading && messages.length === 0) {
    return <p className="m-0 text-xs text-ink-3">Loading conversation…</p>;
  }
  if (error && messages.length === 0) {
    return (
      <p role="alert" className="m-0 text-xs text-danger">
        {error}
      </p>
    );
  }
  if (messages.length === 0) {
    return (
      <p className="m-0 text-xs text-ink-3">
        {isWorking ? "Waiting for the agent to reply…" : "No messages in this conversation yet."}
      </p>
    );
  }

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
          const isUser = msg.role === "user";
          const displayBody = isUser ? stripProjectT3PromptHeader(msg.text) : msg.text;
          return (
            <li
              key={msg.position}
              className={`flex flex-col gap-1.5 rounded-md border px-3 py-2.5 ${
                isUser ? "border-rule bg-paper text-ink" : "border-accent/25 bg-accent-soft/40 text-ink"
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-2xs text-ink-3">
                <span className="font-semibold text-ink-2">{isUser ? "You" : "Agent"}</span>
                {msg.updatedAt && (
                  <time dateTime={msg.updatedAt} title={formatFullTimestamp(msg.updatedAt)}>
                    {formatTimeAgo(msg.updatedAt)}
                  </time>
                )}
              </div>
              {isUser ? (
                <p className="m-0 whitespace-pre-wrap text-sm text-ink">{displayBody}</p>
              ) : (
                <Markdown content={displayBody} className="text-sm text-ink" />
              )}
              {msg.truncated && (
                <p className="m-0 text-2xs italic text-ink-3">
                  Message cut short.{" "}
                  {link ? (
                    <a href={link} target="_blank" rel="noreferrer" className="text-accent-ink underline">
                      Open in T3 for the full text
                    </a>
                  ) : (
                    "Open in T3 for the full text."
                  )}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {isWorking && (
        <p role="status" className="m-0 flex items-center gap-2 text-xs text-ink-3">
          <span aria-hidden="true" className="inline-block size-1.5 animate-pulse rounded-full bg-accent" />
          Agent is working…
        </p>
      )}
    </div>
  );
}
