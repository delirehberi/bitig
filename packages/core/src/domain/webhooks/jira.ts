import type { ExtractedFields } from "./values";
import { recordValue, asNonEmptyString, extractTextOrAdf, normalizeExternalLabels, normalizeExternalPriority, firstText, prefixTitle, metadataLines } from "./values";

export function extractJiraFields(payload: Readonly<Record<string, unknown>>): ExtractedFields {
  const issue = recordValue(payload.issue) ?? {};
  const fields = recordValue(issue.fields) ?? recordValue(payload.fields) ?? {};
  return jiraFields(payload, issue, fields);
}

function jiraFields(payload: Readonly<Record<string, unknown>>, issue: Readonly<Record<string, unknown>>, fields: Readonly<Record<string, unknown>>): ExtractedFields {

  const issueKey = asNonEmptyString(issue.key ?? payload.key);
  const summary = firstText([fields.summary, payload.summary, payload.title]);
  const title = prefixTitle(summary, issueKey === undefined ? undefined : `[${issueKey}]`);

  const bodyText = extractTextOrAdf(fields.description ?? payload.description);
  const issueType = asNonEmptyString(recordValue(fields.issuetype)?.name);
  const browseUrl = asNonEmptyString(payload.url ?? issue.self);

  const parts: string[] = [];
  if (bodyText !== undefined) parts.push(bodyText);
  const meta = metadataLines([["Jira Key", issueKey], ["Type", issueType], ["Source", browseUrl]]);
  if (meta.length > 0) parts.push(meta.join("\n"));

  const labels = ["jira", ...normalizeExternalLabels(fields.labels ?? payload.labels)];
  if (issueType !== undefined) labels.push(issueType.toLowerCase().replaceAll(/\s+/g, "-"));

  return {
    title,
    description: parts.length > 0 ? parts.join("\n\n") : undefined,
    priority: normalizeExternalPriority(fields.priority ?? payload.priority),
    labels,
  };
}
