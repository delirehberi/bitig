import {
  PROJECT_MEMORY_ALL_ROLES,
  PROJECT_MEMORY_KINDS,
  type CreateProjectMemoryInput,
  type ProjectMemoryEntry,
  type ProjectMemoryKind,
  type ProjectMemoryStatus,
  type Task,
  type UpdateProjectMemoryInput,
} from "@bitig/core";

export const MEMORY_KIND_LABELS: Readonly<Record<ProjectMemoryKind, string>> = {
  architecture: "Architecture",
  convention: "Conventions",
  decision: "Decisions",
  gotcha: "Gotchas",
  command: "Commands",
  glossary: "Glossary",
  file_map: "File Map",
};

export const MEMORY_STATUS_LABELS: Readonly<Record<ProjectMemoryStatus, string>> = {
  active: "Active",
  needs_verify: "Needs verify",
  superseded: "Superseded",
};

export type MemoryStatusFilter = "all" | "active" | "needs_verify" | "superseded" | "contradictions";

export interface MemoryEntryDraft {
  readonly kind: ProjectMemoryKind;
  readonly title: string;
  readonly body: string;
  readonly tagsText: string;
  readonly roleScope: string;
  readonly anchorsText: string;
  readonly sourceCommit: string;
}

export interface MemoryKindGroup {
  readonly kind: ProjectMemoryKind;
  readonly label: string;
  readonly entries: readonly ProjectMemoryEntry[];
}

export function emptyMemoryEntryDraft(): MemoryEntryDraft {
  return {
    kind: "convention",
    title: "",
    body: "",
    tagsText: "",
    roleScope: PROJECT_MEMORY_ALL_ROLES,
    anchorsText: "",
    sourceCommit: "",
  };
}

export function memoryEntryDraftFrom(entry: ProjectMemoryEntry): MemoryEntryDraft {
  return {
    kind: entry.kind,
    title: entry.title,
    body: entry.body,
    tagsText: entry.tags.join(", "),
    roleScope: entry.roleScope,
    anchorsText: entry.anchors.join("\n"),
    sourceCommit: entry.sourceCommit ?? "",
  };
}

function dedupeTrimmed(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

export function parseTagsText(text: string): string[] {
  return dedupeTrimmed(text.split(/[,\n]+/));
}

export function parseAnchorsText(text: string): string[] {
  return dedupeTrimmed(text.split(/\r?\n/));
}

export function draftToCreateInput(draft: MemoryEntryDraft): CreateProjectMemoryInput {
  const sourceCommit = draft.sourceCommit.trim();
  return {
    kind: draft.kind,
    title: draft.title.trim(),
    body: draft.body.trim(),
    tags: parseTagsText(draft.tagsText),
    roleScope: draft.roleScope.trim() || PROJECT_MEMORY_ALL_ROLES,
    anchors: parseAnchorsText(draft.anchorsText),
    sourceCommit: sourceCommit.length > 0 ? sourceCommit : null,
    authoritative: true,
  };
}

export function draftToUpdatePatch(draft: MemoryEntryDraft): UpdateProjectMemoryInput {
  const sourceCommit = draft.sourceCommit.trim();
  return {
    kind: draft.kind,
    title: draft.title.trim(),
    body: draft.body.trim(),
    tags: parseTagsText(draft.tagsText),
    roleScope: draft.roleScope.trim() || PROJECT_MEMORY_ALL_ROLES,
    anchors: parseAnchorsText(draft.anchorsText),
    sourceCommit: sourceCommit.length > 0 ? sourceCommit : null,
    authoritative: true,
  };
}

export function collectMemoryTags(entries: readonly ProjectMemoryEntry[]): string[] {
  const tags = new Set<string>();
  for (const entry of entries) {
    for (const tag of entry.tags) {
      tags.add(tag);
    }
  }
  return [...tags].sort((a, b) => a.localeCompare(b));
}

export function filterMemoryEntries(
  entries: readonly ProjectMemoryEntry[],
  options: { readonly statusFilter: MemoryStatusFilter; readonly tagFilter: string },
): ProjectMemoryEntry[] {
  const normalizedTag = options.tagFilter.trim().toLowerCase();
  return entries.filter((entry) => {
    if (options.statusFilter === "contradictions") {
      if (!entry.contradiction) return false;
    } else if (options.statusFilter !== "all" && entry.status !== options.statusFilter) {
      return false;
    }
    if (normalizedTag.length > 0) {
      const hasTag = entry.tags.some((tag) => tag.toLowerCase() === normalizedTag);
      if (!hasTag) return false;
    }
    return true;
  });
}

export function groupMemoryEntriesByKind(entries: readonly ProjectMemoryEntry[]): MemoryKindGroup[] {
  const byKind = new Map<ProjectMemoryKind, ProjectMemoryEntry[]>();
  for (const entry of entries) {
    const list = byKind.get(entry.kind) ?? [];
    list.push(entry);
    byKind.set(entry.kind, list);
  }
  return PROJECT_MEMORY_KINDS.flatMap((kind) => {
    const groupEntries = byKind.get(kind);
    if (!groupEntries || groupEntries.length === 0) return [];
    return [{ kind, label: MEMORY_KIND_LABELS[kind], entries: groupEntries }];
  });
}

const SHORT_SHA_LENGTH = 7;

export function shortCommitSha(commit: string): string {
  return commit.length > SHORT_SHA_LENGTH ? commit.slice(0, SHORT_SHA_LENGTH) : commit;
}

export interface ResolvedSourceTask {
  readonly label: string;
  readonly hrefCode: string | null;
}

export function resolveSourceTask(
  sourceTaskId: string | null,
  taskCodes: Readonly<Record<string, string>>,
  tasks: readonly Task[],
  projectKey?: string,
): ResolvedSourceTask | null {
  if (!sourceTaskId) return null;
  const fromApi = taskCodes[sourceTaskId];
  if (fromApi) return { label: fromApi, hrefCode: fromApi };
  const match = tasks.find((task) => {
    if (task.id === sourceTaskId) return true;
    return projectKey !== undefined && task.number !== undefined
      ? `${projectKey}-${String(task.number)}` === sourceTaskId
      : false;
  });
  if (match && projectKey && match.number !== undefined) {
    const code = `${projectKey}-${String(match.number)}`;
    return { label: code, hrefCode: code };
  }
  // If sourceTaskId already looks like a ticket code (e.g. BIT-230), treat it as linkable.
  if (/^[A-Z][A-Z0-9]+-\d+$/.test(sourceTaskId)) {
    return { label: sourceTaskId, hrefCode: sourceTaskId };
  }
  return { label: sourceTaskId, hrefCode: null };
}
