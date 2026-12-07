import type { Project, ProjectT3Thread } from "@bitig/core";
import { hrefFor } from "../../routing/router";
import { normalizeTaskRefKey } from "./conversation-task-links";

export {
  buildTaskDiscussionPrompt,
  readConversationTaskSeed,
  recordConversationLinkedTasks,
  resolveConversationLinkedTasks,
  saveConversationTaskSeed,
  type ConversationLinkedTask,
} from "./conversation-task-links";

/** Where the conversation screen remembers the last time each thread was opened (#BIT-272). */
export const CONVERSATION_SEEN_STORAGE_KEY = "bitig:conversations-seen";
/** Number of recent conversations shown on the Overview homepage (#BIT-274). */
export const RECENT_CONVERSATIONS_LIMIT = 3;

const NEW_CONVERSATION_PARAM = "new";
const DISCUSS_TASK_PARAM = "discuss";
const HTTP_URL_PATTERN = /^https?:\/\//i;

/** Last-seen timestamp (ISO) per Bitig thread ID, kept in this browser only. */
export type ConversationSeenMap = Readonly<Record<string, string>>;

/** A conversation with the project it belongs to; none for an idea that has no project yet (#BIT-277). */
export interface ConversationRow {
  readonly thread: ProjectT3Thread;
  readonly project: Project | undefined;
}

/** A conversation that belongs to a project. */
export interface ProjectConversationRow extends ConversationRow {
  readonly project: Project;
}

/** The project filter value that selects conversations without a project (#BIT-277). */
export const NO_PROJECT_FILTER = "none";

/** T3 links come from the host; only http(s) URLs are rendered as links. */
export function safeHttpUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim().replace(/^<|>$/g, "").trim();
  return trimmed && HTTP_URL_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.trim().length > 0 ? err.message : fallback;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}

/** Reads the seen map; a missing or unreadable entry means nothing was marked seen yet. */
export function readConversationSeen(): ConversationSeenMap {
  try {
    const raw = window.localStorage.getItem(CONVERSATION_SEEN_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    return isStringRecord(parsed) ? parsed : {};
  } catch {
    // Storage can be blocked or hold corrupt JSON; the dot then falls back to thread timestamps.
    return {};
  }
}

/** Records that a thread was read up to its latest update. */
export function markConversationSeen(thread: ProjectT3Thread): void {
  try {
    const next = { ...readConversationSeen(), [thread.id]: thread.updatedAt };
    window.localStorage.setItem(CONVERSATION_SEEN_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage can be full or blocked; the dot then stays visible until the thread is read again.
  }
}

/**
 * A conversation is unread when the agent updated it after the person last opened it. Threads never
 * opened here compare against their start, so a reply that arrives while nobody watches shows a dot.
 */
export function isConversationUnread(thread: ProjectT3Thread, seen: ConversationSeenMap): boolean {
  const lastSeen = seen[thread.id] ?? thread.startedAt;
  return Date.parse(thread.updatedAt) > Date.parse(lastSeen);
}

/** Pinned conversations on top, then newest activity first (#BIT-273). */
export function sortConversations(threads: readonly ProjectT3Thread[]): ProjectT3Thread[] {
  return [...threads].sort((a, b) => {
    const aPinned = Boolean(a.pinnedAt);
    const bPinned = Boolean(b.pinnedAt);
    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }
    const updatedDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (updatedDiff !== 0) {
      return updatedDiff;
    }
    if (a.pinnedAt && b.pinnedAt) {
      const pinnedDiff = Date.parse(b.pinnedAt) - Date.parse(a.pinnedAt);
      if (pinnedDiff !== 0) return pinnedDiff;
    }
    return b.id.localeCompare(a.id);
  });
}

/** Returns the N most recently updated non-archived conversations across active projects (#BIT-274). */
export function recentConversationRows(
  threads: readonly ProjectT3Thread[],
  projects: readonly Project[],
  limit = RECENT_CONVERSATIONS_LIMIT,
): ProjectConversationRow[] {
  const projectsById = new Map(projects.map((project) => [project.id, project]));
  return [...threads]
    .filter((thread) => !thread.archivedAt && thread.projectId !== undefined && projectsById.has(thread.projectId))
    .sort((a, b) => {
      const updatedDiff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      return updatedDiff !== 0 ? updatedDiff : b.id.localeCompare(a.id);
    })
    .slice(0, limit)
    .flatMap((thread) => {
      const project = thread.projectId === undefined ? undefined : projectsById.get(thread.projectId);
      return project ? [{ thread, project }] : [];
    });
}

export type ConversationModeFilter = "all" | "planning" | "work";
export type ConversationStateFilter = "all" | "working" | "waiting" | "idle";

export interface ConversationFilters {
  readonly query: string;
  readonly projectId: string;
  readonly mode: ConversationModeFilter;
  readonly state: ConversationStateFilter;
  readonly showArchived: boolean;
}

export const DEFAULT_CONVERSATION_FILTERS: ConversationFilters = {
  query: "",
  projectId: "all",
  mode: "all",
  state: "all",
  showArchived: false,
};

/** Maps a thread's detailed live state to the three filter buckets (#BIT-273). */
function conversationStateBucket(
  state: ProjectT3Thread["state"],
): Exclude<ConversationStateFilter, "all"> {
  switch (state) {
    case "queued":
    case "working":
    case "waiting_subagent":
      return "working";
    case "waiting_for_approval":
      return "waiting";
    case "finished":
    case "stopped":
    case "failed":
    case "limited":
    case "offline":
      return "idle";
  }
}

export function hasNonDefaultConversationFilters(filters: ConversationFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.projectId !== "all" ||
    filters.mode !== "all" ||
    filters.state !== "all" ||
    filters.showArchived
  );
}

function matchesArchiveAndProject(row: ConversationRow, filters: ConversationFilters): boolean {
  const isArchived = Boolean(row.thread.archivedAt);
  if (filters.showArchived !== isArchived) {
    return false;
  }
  const rowProjectId = row.project?.id ?? NO_PROJECT_FILTER;
  return filters.projectId === "all" || rowProjectId === filters.projectId;
}

function matchesModeStateAndQuery(
  thread: ProjectT3Thread,
  filters: ConversationFilters,
  needle: string,
): boolean {
  const mode = thread.mode ?? "work";
  if (filters.mode !== "all" && mode !== filters.mode) {
    return false;
  }
  if (filters.state !== "all" && conversationStateBucket(thread.state) !== filters.state) {
    return false;
  }
  return needle === "" || thread.title.toLowerCase().includes(needle);
}

/** Filters conversation rows by archive status, project, mode, state bucket, and title search (#BIT-273). */
export function filterConversationRows(
  rows: readonly ConversationRow[],
  filters: ConversationFilters,
): ConversationRow[] {
  const needle = filters.query.trim().toLowerCase();
  return rows.filter(
    (row) => matchesArchiveAndProject(row, filters) && matchesModeStateAndQuery(row.thread, filters, needle),
  );
}

/** The project's URL segment: its key, or its ID for projects created before keys existed. */
export function projectRouteKey(project: Project): string {
  return project.key ?? project.id;
}

/** Matches a URL segment to a project by key (case-insensitive) or by ID. */
export function findProjectByRouteKey(projects: readonly Project[], routeKey: string): Project | undefined {
  const wanted = routeKey.toUpperCase();
  return projects.find((project) => project.id === routeKey || project.key?.toUpperCase() === wanted);
}

/** The conversation's page: under its project, or under `/conversations` while it has none (#BIT-277). */
export function conversationHref(row: ConversationRow): string {
  return row.project
    ? hrefFor({ name: "project_conversations", projectKey: projectRouteKey(row.project), threadId: row.thread.id })
    : hrefFor({ name: "conversations", threadId: row.thread.id });
}

/** Builds an in-app href that opens the new planning conversation composer (#BIT-274). */
export function newConversationHref(project?: Project, discussTaskRef?: string): string {
  const base = project
    ? hrefFor({ name: "project_conversations", projectKey: projectRouteKey(project) })
    : hrefFor({ name: "conversations" });
  const params = new URLSearchParams();
  params.set(NEW_CONVERSATION_PARAM, "1");
  const normalizedRef = discussTaskRef ? normalizeTaskRefKey(discussTaskRef) : "";
  if (normalizedRef !== "") {
    params.set(DISCUSS_TASK_PARAM, normalizedRef);
  }
  return `${base}?${params.toString()}`;
}

/** Reads `?new=1` and `?discuss=<ref>` from a location href (#BIT-274). */
export function parseConversationLaunchParams(locationHref: string): {
  readonly isNew: boolean;
  readonly discussRef: string | undefined;
} {
  const url = new URL(locationHref, "http://bitig.local");
  const newParam = url.searchParams.get(NEW_CONVERSATION_PARAM);
  const isNew = newParam === "1" || newParam === "true";
  const rawDiscuss = url.searchParams.get(DISCUSS_TASK_PARAM)?.trim();
  const discussRef = rawDiscuss ? normalizeTaskRefKey(rawDiscuss) : undefined;
  return { isNew, discussRef };
}
