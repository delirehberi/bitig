import type { ExtractedFields } from "./values";
import {
  recordValue,
  asNonEmptyString,
  extractTextOrAdf,
  normalizeExternalLabels,
  normalizeExternalPriority,
  firstText,
  prefixTitle,
  metadataLines,
} from "./values";

export function extractJiraFields(payload: Readonly<Record<string, unknown>>): ExtractedFields {
  const issue = recordValue(payload.issue) ?? {};
  const fields = recordValue(issue.fields) ?? recordValue(payload.fields) ?? {};
  return jiraFields(payload, issue, fields);
}

function jiraDescription(
  bodyText: string | undefined,
  metadata: readonly (readonly [string, string | undefined])[],
): string | undefined {
  const meta = metadataLines(metadata);
  const parts = [bodyText, meta.length > 0 ? meta.join("\n") : undefined].filter((part) => part !== undefined);
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

function jiraFields(
  payload: Readonly<Record<string, unknown>>,
  issue: Readonly<Record<string, unknown>>,
  fields: Readonly<Record<string, unknown>>,
): ExtractedFields {
  const issueKey = asNonEmptyString(issue.key ?? payload.key);
  const summary = firstText([fields.summary, payload.summary, payload.title]);
  const issueType = asNonEmptyString(recordValue(fields.issuetype)?.name);
  const labels = ["jira", ...normalizeExternalLabels(fields.labels ?? payload.labels)];
  if (issueType !== undefined) labels.push(issueType.toLowerCase().replaceAll(/\s+/g, "-"));

  return {
    title: prefixTitle(summary, issueKey === undefined ? undefined : `[${issueKey}]`),
    description: jiraDescription(extractTextOrAdf(fields.description ?? payload.description), [
      ["Jira Key", issueKey],
      ["Type", issueType],
      ["Source", asNonEmptyString(payload.url ?? issue.self)],
    ]),
    priority: normalizeExternalPriority(fields.priority ?? payload.priority),
    labels,
  };
}
