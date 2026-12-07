import { extractTaskMentions, type TaskStatus } from "@bitig/core";
import type { ReactNode } from "react";
import type { MentionResolver } from "../../domain/task-mentions";
import { Link } from "../../routing/Link";
import { taskHref } from "../../routing/router";
import { InlineAttachmentPreview } from "./InlineAttachmentPreview";
import {
  extractAttachmentIdFromUrl,
  isSafeHref,
  isSafeImageSrc,
  unescapeMarkdownLabel,
} from "./markdown-utils";

const MENTION_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  done: "Done",
  archived: "Archived",
};

const INLINE_TOKEN_PATTERN =
  /(`[^`\n]+`)|(!\[((?:\\.|[^\]])*)\]\(([^)\s]+)\))|(\[((?:\\.|[^\]])+)\]\(([^)\s]+)\))|(\*\*([^*]+)\*\*)|(\*([^*\n]+)\*)/g;

/** Plain text with each known `#BIT-64` mention turned into an in-app link to that task. */
function renderText(
  text: string,
  keyPrefix: string,
  resolve: MentionResolver | undefined,
  locationHref: string,
): ReactNode[] {
  if (resolve === undefined) return [text];
  const occurrences = extractTaskMentions(text)
    .flatMap((mention) => {
      const target = resolve(mention.code);
      return target === undefined ? [] : mention.ranges.map((range) => ({ range, target }));
    })
    .sort((a, b) => a.range.start - b.range.start);
  if (occurrences.length === 0) return [text];

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  for (const [index, { range, target }] of occurrences.entries()) {
    if (range.start > lastIndex) nodes.push(text.slice(lastIndex, range.start));
    const closed = target.status === "done" || target.status === "archived";
    const closedClass = closed ? "line-through opacity-70" : "";
    nodes.push(
      <Link
        key={`${keyPrefix}-m${String(index)}`}
        href={taskHref(target.code, locationHref)}
        title={`${target.title} (${MENTION_STATUS_LABELS[target.status]})`}
        className={`font-mono font-semibold text-accent-ink underline decoration-dotted hover:opacity-80 focus-visible:outline-focus ${closedClass}`}
      >
        {text.slice(range.start, range.end)}
      </Link>,
    );
    lastIndex = range.end;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function renderImageToken(key: string, full: string, imageAlt: string, imageUrl: string): ReactNode {
  const cleanAlt = unescapeMarkdownLabel(imageAlt);
  const attachmentId = extractAttachmentIdFromUrl(imageUrl);
  if (attachmentId !== null) {
    return <InlineAttachmentPreview key={key} attachmentId={attachmentId} label={cleanAlt} isImageSyntax />;
  }
  if (isSafeImageSrc(imageUrl)) {
    return (
      <img
        key={key}
        src={imageUrl.trim()}
        alt={cleanAlt}
        className="my-1 max-h-72 max-w-full rounded border border-rule object-contain"
      />
    );
  }
  return full;
}

function renderLinkToken(options: {
  readonly key: string;
  readonly full: string;
  readonly linkLabel: string;
  readonly linkUrl: string;
  readonly locationHref: string;
}): ReactNode {
  const { key, full, linkLabel, linkUrl, locationHref } = options;
  const cleanLabel = unescapeMarkdownLabel(linkLabel);
  const attachmentId = extractAttachmentIdFromUrl(linkUrl);
  if (attachmentId !== null) {
    return <InlineAttachmentPreview key={key} attachmentId={attachmentId} label={cleanLabel} isImageSyntax={false} />;
  }
  if (isSafeHref(linkUrl)) {
    return (
      <a
        key={key}
        href={linkUrl.trim()}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-accent-ink underline hover:opacity-80 focus-visible:outline-focus"
      >
        {renderInlineNodes(cleanLabel, `${key}-l`, locationHref)}
      </a>
    );
  }
  return full;
}

function renderMatchedToken(
  match: RegExpExecArray,
  key: string,
  locationHref: string,
  resolve: MentionResolver | undefined,
): ReactNode {
  const [full, codeSpan, , imageAlt, imageUrl, , linkLabel, linkUrl, , boldText, , italicText] = match;
  if (codeSpan !== undefined) {
    return (
      <code key={key} className="rounded bg-paper-2 px-1 py-0.5 font-mono text-xs text-ink">
        {codeSpan.slice(1, -1)}
      </code>
    );
  }
  if (imageAlt !== undefined && imageUrl !== undefined) {
    return renderImageToken(key, full, imageAlt, imageUrl);
  }
  if (linkLabel !== undefined && linkUrl !== undefined) {
    return renderLinkToken({ key, full, linkLabel, linkUrl, locationHref });
  }
  if (boldText !== undefined) {
    return (
      <strong key={key} className="font-semibold text-ink">
        {renderInlineNodes(boldText, `${key}-b`, locationHref, resolve)}
      </strong>
    );
  }
  if (italicText !== undefined) {
    return (
      <em key={key} className="italic">
        {renderInlineNodes(italicText, `${key}-i`, locationHref, resolve)}
      </em>
    );
  }
  return full;
}

function renderInlineNodes(
  text: string,
  keyPrefix: string,
  locationHref: string,
  resolve?: MentionResolver,
): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;

  for (const match of text.matchAll(INLINE_TOKEN_PATTERN)) {
    const matchIndex = match.index;
    if (matchIndex > lastIndex) {
      nodes.push(
        ...renderText(text.slice(lastIndex, matchIndex), `${keyPrefix}-t${String(tokenIndex)}`, resolve, locationHref),
      );
    }
    const key = `${keyPrefix}-${String(tokenIndex++)}`;
    nodes.push(renderMatchedToken(match, key, locationHref, resolve));
    lastIndex = matchIndex + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(...renderText(text.slice(lastIndex), `${keyPrefix}-t${String(tokenIndex)}`, resolve, locationHref));
  }
  return nodes;
}

export function MarkdownInline({
  text,
  keyPrefix,
  locationHref,
  resolve,
}: {
  readonly text: string;
  readonly keyPrefix: string;
  readonly locationHref: string;
  readonly resolve?: MentionResolver | undefined;
}) {
  return <>{renderInlineNodes(text, keyPrefix, locationHref, resolve)}</>;
}
