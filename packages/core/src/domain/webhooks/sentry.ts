import type { ExtractedFields } from "./values";
import { recordValue, asNonEmptyString, normalizeExternalPriority, firstText, prefixTitle, metadataLines } from "./values";

interface SentryFields {
  payload: Readonly<Record<string, unknown>>;
  issue: Readonly<Record<string, unknown>>;
  event: Readonly<Record<string, unknown>>;
}

function sentryTitle({ payload, issue, event }: SentryFields): string | undefined {
  return firstText([issue.title, event.title, payload.message, payload.title, issue.culprit, payload.culprit]);
}

function sentryMetadata({ payload, issue, event }: SentryFields): string[] {
  const project = recordValue(issue.project);
  return metadataLines([
    ["Project", asNonEmptyString(project?.slug ?? project?.name ?? payload.project_name ?? payload.project)],
    ["Level", asNonEmptyString(issue.level ?? event.level ?? payload.level)],
    ["Location", sentryLocation(issue.culprit ?? event.culprit ?? payload.culprit)],
    ["Sentry Issue", asNonEmptyString(issue.permalink ?? event.web_url ?? payload.url)],
  ]);
}

function sentryLocation(value: unknown): string | undefined {
  const text = asNonEmptyString(value);
  return text === undefined ? undefined : `\`${text}\``;
}

export function extractSentryFields(payload: Readonly<Record<string, unknown>>): ExtractedFields {
  const data = recordValue(payload.data);
  const issue = recordValue(data?.issue) ?? recordValue(payload.issue) ?? {};
  const event = recordValue(data?.event) ?? recordValue(payload.event) ?? {};
  return sentryFields({ payload, issue, event });
}

function sentryFields(source: SentryFields): ExtractedFields {
  const { payload, issue, event } = source;
  const shortId = asNonEmptyString(issue.shortId ?? payload.short_id);
  const rawTitle = sentryTitle(source);
  const title = prefixTitle(rawTitle, shortId === undefined ? undefined : `[${shortId}]`);
  const level = asNonEmptyString(issue.level ?? event.level ?? payload.level);
  const message = asNonEmptyString(event.message ?? payload.message);

  const lines: string[] = [];
  if (message !== undefined && message !== rawTitle) {
    lines.push(message, "");
  }
  const meta = sentryMetadata(source);
  if (meta.length > 0) lines.push(...meta);

  const labels = ["sentry"];
  if (level !== undefined) labels.push(level.toLowerCase());

  return {
    title,
    description: lines.length > 0 ? lines.join("\n") : undefined,
    priority: normalizeExternalPriority(level),
    labels,
  };
}
