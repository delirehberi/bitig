import type { Project, ProjectT3Thread } from "@bitig/core";

/** Where the conversation screen remembers the last time each thread was opened (#BIT-272). */
export const CONVERSATION_SEEN_STORAGE_KEY = "bitig:conversations-seen";
const HTTP_URL_PATTERN = /^https?:\/\//i;

/** Last-seen timestamp (ISO) per Bitig thread ID, kept in this browser only. */
export type ConversationSeenMap = Readonly<Record<string, string>>;

/** A conversation with the project it belongs to. */
export interface ConversationRow {
  readonly thread: ProjectT3Thread;
  readonly project: Project;
}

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

/** Newest activity first. */
export function sortConversations(threads: readonly ProjectT3Thread[]): ProjectT3Thread[] {
  return [...threads].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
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
