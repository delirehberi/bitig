import type { ExtractedFields } from "./values";
import {
  recordValue,
  asNonEmptyString,
  normalizeExternalPriority,
  firstText,
  prefixTitle,
  metadataLines,
} from "./values";

interface SentryFields {
  payload: Readonly<Record<string, unknown>>;
  issue: Readonly<Record<string, unknown>>;
  event: Readonly<Record<string, unknown>>;
}

function sentryTitle({ payload, issue, event }: SentryFields): string | undefined {
  return firstText([issue.title, event.title, payload.message, payload.title, issue.culprit, payload.culprit]);
}

function sentryProject({ payload, issue }: SentryFields): string | undefined {
  const project = recordValue(issue.project);
  return asNonEmptyString(project?.slug ?? project?.name ?? payload.project_name ?? payload.project);
}

function sentryLevel({ payload, issue, event }: SentryFields): string | undefined {
  return asNonEmptyString(issue.level ?? event.level ?? payload.level);
}

function sentryMetadata(source: SentryFields): string[] {
  const { payload, issue, event } = source;
  return metadataLines([
    ["Project", sentryProject(source)],
    ["Level", sentryLevel(source)],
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

/** The event message (when it adds to the title) above the Sentry metadata lines. */
function sentryDescription(source: SentryFields, rawTitle: string | undefined): string | undefined {
  const message = asNonEmptyString(source.event.message ?? source.payload.message);
  const lines = message !== undefined && message !== rawTitle ? [message, ""] : [];
  lines.push(...sentryMetadata(source));
  return lines.length > 0 ? lines.join("\n") : undefined;
}

function sentryFields(source: SentryFields): ExtractedFields {
  const shortId = asNonEmptyString(source.issue.shortId ?? source.payload.short_id);
  const rawTitle = sentryTitle(source);
  const level = sentryLevel(source);

  return {
    title: prefixTitle(rawTitle, shortId === undefined ? undefined : `[${shortId}]`),
    description: sentryDescription(source, rawTitle),
    priority: normalizeExternalPriority(level),
    labels: level === undefined ? ["sentry"] : ["sentry", level.toLowerCase()],
  };
}
