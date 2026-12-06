import {
  extractTaskMentions,
  stripProjectT3PromptHeader,
  type Project,
  type ProjectT3Thread,
  type T3ThreadMessage,
  type TaskStatus,
} from "@bitig/core";
import type { MentionResolver } from "../../domain/task-mentions";
import { hrefFor } from "../../routing/router";

/** Where the conversation screen remembers the last time each thread was opened (#BIT-272). */
export const CONVERSATION_SEEN_STORAGE_KEY = "bitig:conversations-seen";
/** Pending task seeds passed from "Discuss this task" into a new planning conversation (#BIT-274). */
export const CONVERSATION_TASK_SEEDS_STORAGE_KEY = "bitig:conversation-task-seeds";
/** Task codes linked to a conversation thread, kept even if the thread title is renamed (#BIT-274). */
export const CONVERSATION_LINKED_TASKS_STORAGE_KEY = "bitig:conversation-linked-tasks";
/** Number of recent conversations shown on the Overview homepage (#BIT-274). */
export const RECENT_CONVERSATIONS_LIMIT = 3;

const NEW_CONVERSATION_PARAM = "new";
const DISCUSS_TASK_PARAM = "discuss";
const MAX_STORED_TASK_SEEDS = 25;
const MAX_SEEDED_DESCRIPTION_CHARS = 16_000;
const TICKET_CODE_PATTERN = /^[A-Z][A-Z0-9]*-\d+$/i;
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

/** Task details carried from the task page into a new planning conversation (#BIT-274). */
export interface ConversationTaskSeed {
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly status?: TaskStatus | undefined;
}

/** A task shown under Linked tasks in the conversation right rail (#BIT-274). */
export interface ConversationLinkedTask {
  readonly code: string;
  readonly title?: string | undefined;
  readonly status?: TaskStatus | undefined;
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
export function conversationStateBucket(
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

/** Filters conversation rows by archive status, project, mode, state bucket, and title search (#BIT-273). */
export function filterConversationRows(
  rows: readonly ConversationRow[],
  filters: ConversationFilters,
): ConversationRow[] {
  const needle = filters.query.trim().toLowerCase();
  return rows.filter(({ thread, project }) => {
    const isArchived = Boolean(thread.archivedAt);
    if (filters.showArchived ? !isArchived : isArchived) {
      return false;
    }
    if (filters.projectId !== "all" && (project?.id ?? NO_PROJECT_FILTER) !== filters.projectId) {
      return false;
    }
    const mode = thread.mode ?? "work";
    if (filters.mode !== "all" && mode !== filters.mode) {
      return false;
    }
    if (filters.state !== "all" && conversationStateBucket(thread.state) !== filters.state) {
      return false;
    }
    if (needle !== "" && !thread.title.toLowerCase().includes(needle)) {
      return false;
    }
    return true;
  });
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

function normalizeTaskRefKey(ref: string): string {
  const trimmed = ref.trim();
  return TICKET_CODE_PATTERN.test(trimmed) ? trimmed.toUpperCase() : trimmed;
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

const fallbackTaskSeeds = new Map<string, ConversationTaskSeed>();
const fallbackLinkedTasks = new Map<string, readonly string[]>();

function readTaskSeedStore(): Record<string, ConversationTaskSeed> {
  try {
    const raw = window.localStorage.getItem(CONVERSATION_TASK_SEEDS_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, ConversationTaskSeed> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
      const rec = entry as Record<string, unknown>;
      if (typeof rec.code === "string" && typeof rec.title === "string" && typeof rec.description === "string") {
        out[key] = {
          code: rec.code,
          title: rec.title,
          description: rec.description,
          ...(typeof rec.status === "string" ? { status: rec.status as TaskStatus } : {}),
        };
      }
    }
    return out;
  } catch {
    return Object.fromEntries(fallbackTaskSeeds);
  }
}

/** Saves task context before navigating to "Discuss this task" (#BIT-274). */
export function saveConversationTaskSeed(seed: ConversationTaskSeed): void {
  const key = normalizeTaskRefKey(seed.code);
  if (!key) return;
  const normalized: ConversationTaskSeed = { ...seed, code: key };
  try {
    const existing = readTaskSeedStore();
    const entries = Object.entries(existing).filter(([k]) => k !== key);
    const bounded = entries.slice(-(MAX_STORED_TASK_SEEDS - 1));
    bounded.push([key, normalized]);
    window.localStorage.setItem(CONVERSATION_TASK_SEEDS_STORAGE_KEY, JSON.stringify(Object.fromEntries(bounded)));
  } catch {
    // Storage can be blocked in private browsing; keep an in-memory copy for in-app navigation.
    fallbackTaskSeeds.delete(key);
    if (fallbackTaskSeeds.size >= MAX_STORED_TASK_SEEDS) {
      const oldest = fallbackTaskSeeds.keys().next().value;
      if (oldest !== undefined) fallbackTaskSeeds.delete(oldest);
    }
    fallbackTaskSeeds.set(key, normalized);
  }
}

export function readConversationTaskSeed(ref: string): ConversationTaskSeed | undefined {
  const key = normalizeTaskRefKey(ref);
  return key ? readTaskSeedStore()[key] : undefined;
}

/** Builds the initial planning prompt seeded with the task's code, title, and description (#BIT-274). */
export function buildTaskDiscussionPrompt(seed: ConversationTaskSeed): string {
  const code = normalizeTaskRefKey(seed.code);
  const label = TICKET_CODE_PATTERN.test(code) ? `#${code}` : `Task ${code}`;
  const header = seed.title.trim() ? `${label}: ${seed.title.trim()}` : label;
  const trimmedDesc = seed.description.trim();
  if (!trimmedDesc) {
    return `${header}\n\n`;
  }
  const boundedDesc =
    trimmedDesc.length <= MAX_SEEDED_DESCRIPTION_CHARS
      ? trimmedDesc
      : `${trimmedDesc.slice(0, MAX_SEEDED_DESCRIPTION_CHARS - 1).trimEnd()}\u2026`;
  return `${header}\n\n${boundedDesc}\n\n`;
}

function readLinkedTasksStore(): Record<string, readonly string[]> {
  try {
    const raw = window.localStorage.getItem(CONVERSATION_LINKED_TASKS_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, readonly string[]> = {};
    for (const [threadId, value] of Object.entries(parsed)) {
      if (Array.isArray(value)) {
        const codes = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
        if (codes.length > 0) out[threadId] = codes;
      }
    }
    return out;
  } catch {
    return Object.fromEntries(fallbackLinkedTasks);
  }
}

/** Records task refs linked to a newly created conversation (#BIT-274). */
export function recordConversationLinkedTasks(threadId: string, refs: readonly string[]): void {
  const normalized = [...new Set(refs.map(normalizeTaskRefKey).filter((ref) => ref.length > 0))];
  if (normalized.length === 0) return;
  try {
    const prev = readLinkedTasksStore();
    const merged = [...new Set([...(prev[threadId] ?? []), ...normalized])];
    window.localStorage.setItem(
      CONVERSATION_LINKED_TASKS_STORAGE_KEY,
      JSON.stringify({ ...prev, [threadId]: merged }),
    );
  } catch {
    const existing = fallbackLinkedTasks.get(threadId) ?? [];
    fallbackLinkedTasks.set(threadId, [...new Set([...existing, ...normalized])]);
  }
}

export function readConversationLinkedTasks(threadId: string): readonly string[] {
  return readLinkedTasksStore()[threadId] ?? [];
}

/** Resolves all tasks linked to an open or composing conversation (#BIT-274). */
export function resolveConversationLinkedTasks(options: {
  readonly thread?: ProjectT3Thread | undefined;
  readonly messages?: readonly T3ThreadMessage[] | undefined;
  readonly pendingRef?: string | undefined;
  readonly resolveMention?: MentionResolver | undefined;
}): ConversationLinkedTask[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  function add(raw: string | undefined) {
    if (!raw) return;
    const key = normalizeTaskRefKey(raw);
    if (!key || seen.has(key)) return;
    seen.add(key);
    ordered.push(key);
  }

  add(options.pendingRef);
  if (options.thread) {
    for (const stored of readConversationLinkedTasks(options.thread.id)) {
      add(stored);
    }
    for (const mention of extractTaskMentions(options.thread.title)) {
      add(mention.code);
    }
  }
  for (const msg of options.messages ?? []) {
    if (msg.role !== "user") continue;
    for (const mention of extractTaskMentions(stripProjectT3PromptHeader(msg.text))) {
      add(mention.code);
    }
  }

  return ordered.map((code) => {
    const target = options.resolveMention?.(code);
    const seed = readConversationTaskSeed(code);
    const title = target?.title ?? seed?.title;
    const status = target?.status ?? seed?.status;
    return {
      code,
      ...(title ? { title } : {}),
      ...(status ? { status } : {}),
    };
  });
}
