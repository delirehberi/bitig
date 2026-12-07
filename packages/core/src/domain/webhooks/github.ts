import type { ExtractedFields } from "./values";
import { isRecord, asNonEmptyString, normalizeExternalLabels, normalizeExternalPriority } from "./values";

export function extractGithubFields(payload: Readonly<Record<string, unknown>>): ExtractedFields {
  const issue = isRecord(payload.issue) ? payload.issue : undefined;
  const pr = isRecord(payload.pull_request) ? payload.pull_request : undefined;
  const commit = isRecord(payload.head_commit) ? payload.head_commit : undefined;
  const repo = isRecord(payload.repository) ? asNonEmptyString(payload.repository.full_name) : undefined;

  const number = asNonEmptyString(issue?.number ?? pr?.number);
  const rawTitle =
    asNonEmptyString(issue?.title) ??
    asNonEmptyString(pr?.title) ??
    asNonEmptyString(commit?.message)?.split("\n")[0] ??
    asNonEmptyString(payload.title);

  const title =
    rawTitle !== undefined
      ? number !== undefined && !rawTitle.startsWith(`#${number}`)
        ? `#${number} ${rawTitle}`
        : rawTitle
      : undefined;

  const body = asNonEmptyString(issue?.body ?? pr?.body ?? payload.body ?? payload.description);
  const htmlUrl = asNonEmptyString(issue?.html_url ?? pr?.html_url ?? commit?.url ?? payload.html_url);

  const parts: string[] = [];
  if (body !== undefined) parts.push(body);
  const meta: string[] = [];
  if (repo !== undefined) meta.push(`- **Repository:** ${repo}`);
  if (htmlUrl !== undefined) meta.push(`- **GitHub Link:** ${htmlUrl}`);
  if (meta.length > 0) parts.push(meta.join("\n"));

  const labels = ["github", ...normalizeExternalLabels(issue?.labels ?? pr?.labels ?? payload.labels)];

  return {
    title,
    description: parts.length > 0 ? parts.join("\n\n") : undefined,
    priority: normalizeExternalPriority(payload.priority ?? payload.severity),
    labels,
  };
}
