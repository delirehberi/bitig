import { stripProjectT3PromptHeader, type T3ThreadMessage } from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Markdown } from "../Markdown";

/** One message of a conversation. */
export function ConversationMessage({
  message,
  link,
}: {
  readonly message: T3ThreadMessage;
  readonly link: string | undefined;
}) {
  const isUser = message.role === "user";
  const isPlan = message.role === "plan";
  const cardClass = isUser
    ? "border-rule bg-paper text-ink"
    : isPlan
      ? "border-rule bg-paper-2 text-ink"
      : "border-accent/25 bg-accent-soft/40 text-ink";
  const label = isUser ? "You" : isPlan ? "Plan" : "Agent";
  return (
    <li className={`flex flex-col gap-1.5 rounded-md border px-3 py-2.5 ${cardClass}`}>
      <div className="flex items-center justify-between gap-2 text-2xs text-ink-3">
        <span className="font-semibold text-ink-2">{label}</span>
        {message.updatedAt && (
          <time dateTime={message.updatedAt} title={formatFullTimestamp(message.updatedAt)}>
            {formatTimeAgo(message.updatedAt)}
          </time>
        )}
      </div>
      {isUser ? (
        <p className="m-0 whitespace-pre-wrap text-sm text-ink">{stripProjectT3PromptHeader(message.text)}</p>
      ) : (
        <Markdown content={message.text} className="text-sm text-ink" />
      )}
      {message.truncated && (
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
}
