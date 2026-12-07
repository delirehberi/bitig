import type { ExtractedFields } from "./values";
import { recordValue, asNonEmptyString, firstText, metadataLines, prefixTitle, normalizeExternalLabels, normalizeExternalPriority } from "./values";

function githubSources(payload: Readonly<Record<string, unknown>>) {
  return {
    issue: recordValue(payload.issue),
    pr: recordValue(payload.pull_request),
    commit: recordValue(payload.head_commit),
  };
}

type GithubSources = ReturnType<typeof githubSources>;

/** The issue, else the pull request: both carry the same fields. */
function githubSubject({ issue, pr }: GithubSources, field: string): unknown {
  return issue?.[field] ?? pr?.[field];
}

function githubTitle(
  payload: Readonly<Record<string, unknown>>,
  sources: GithubSources,
): string | undefined {
  const { issue, pr, commit } = sources;
  const number = asNonEmptyString(githubSubject(sources, "number"));
  const title =
    firstText([issue?.title, pr?.title]) ??
    asNonEmptyString(commit?.message)?.split("\n")[0] ??
    asNonEmptyString(payload.title);
  return prefixTitle(title, number === undefined ? undefined : `#${number}`);
}

function githubDescription(
  payload: Readonly<Record<string, unknown>>,
  sources: GithubSources,
): string | undefined {
  const body = asNonEmptyString(githubSubject(sources, "body") ?? payload.body ?? payload.description);
  const htmlUrl = githubSubject(sources, "html_url") ?? sources.commit?.url ?? payload.html_url;
  const meta = metadataLines([
    ["Repository", asNonEmptyString(recordValue(payload.repository)?.full_name)],
    ["GitHub Link", asNonEmptyString(htmlUrl)],
  ]);
  const parts = [body, meta.length > 0 ? meta.join("\n") : undefined].filter(
    (part) => part !== undefined,
  );
  return parts.length > 0 ? parts.join("\n\n") : undefined;
}

export function extractGithubFields(payload: Readonly<Record<string, unknown>>): ExtractedFields {
  const sources = githubSources(payload);
  return {
    title: githubTitle(payload, sources),
    description: githubDescription(payload, sources),
    priority: normalizeExternalPriority(payload.priority ?? payload.severity),
    labels: ["github", ...normalizeExternalLabels(githubSubject(sources, "labels") ?? payload.labels)],
  };
}
