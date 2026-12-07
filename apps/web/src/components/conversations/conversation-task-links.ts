import {
  extractTaskMentions,
  stripProjectT3PromptHeader,
  type ProjectT3Thread,
  type T3ThreadMessage,
  type TaskStatus,
} from "@bitig/core";
import type { MentionResolver } from "../../domain/task-mentions";

/** Pending task seeds passed from "Discuss this task" into a new planning conversation (#BIT-274). */
const CONVERSATION_TASK_SEEDS_STORAGE_KEY = "bitig:conversation-task-seeds";
/** Task codes linked to a conversation thread, kept even if the thread title is renamed (#BIT-274). */
const CONVERSATION_LINKED_TASKS_STORAGE_KEY = "bitig:conversation-linked-tasks";
const MAX_STORED_TASK_SEEDS = 25;
const MAX_SEEDED_DESCRIPTION_CHARS = 16_000;
const TICKET_CODE_PATTERN = /^[A-Z][A-Z0-9]*-\d+$/i;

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

export function normalizeTaskRefKey(ref: string): string {
  const trimmed = ref.trim();
  return TICKET_CODE_PATTERN.test(trimmed) ? trimmed.toUpperCase() : trimmed;
}

const fallbackTaskSeeds = new Map<string, ConversationTaskSeed>();
const fallbackLinkedTasks = new Map<string, readonly string[]>();

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTaskSeedEntry(entry: unknown): ConversationTaskSeed | undefined {
  if (!isObjectRecord(entry)) return undefined;
  if (typeof entry.code !== "string" || typeof entry.title !== "string" || typeof entry.description !== "string") {
    return undefined;
  }
  return {
    code: entry.code,
    title: entry.title,
    description: entry.description,
    ...(typeof entry.status === "string" ? { status: entry.status as TaskStatus } : {}),
  };
}

function readTaskSeedStore(): Record<string, ConversationTaskSeed> {
  try {
    const raw = window.localStorage.getItem(CONVERSATION_TASK_SEEDS_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isObjectRecord(parsed)) return {};
    const out: Record<string, ConversationTaskSeed> = {};
    for (const [key, entry] of Object.entries(parsed)) {
      const seed = parseTaskSeedEntry(entry);
      if (seed) out[key] = seed;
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

function parseLinkedCodes(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const codes = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
  return codes.length > 0 ? codes : undefined;
}

function readLinkedTasksStore(): Record<string, readonly string[]> {
  try {
    const raw = window.localStorage.getItem(CONVERSATION_LINKED_TASKS_STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isObjectRecord(parsed)) return {};
    const out: Record<string, readonly string[]> = {};
    for (const [threadId, value] of Object.entries(parsed)) {
      const codes = parseLinkedCodes(value);
      if (codes) out[threadId] = codes;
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

function collectLinkedTaskCodes(options: {
  readonly thread?: ProjectT3Thread | undefined;
  readonly messages?: readonly T3ThreadMessage[] | undefined;
  readonly pendingRef?: string | undefined;
}): string[] {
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
    for (const stored of readLinkedTasksStore()[options.thread.id] ?? []) {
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
  return ordered;
}

/** Resolves all tasks linked to an open or composing conversation (#BIT-274). */
export function resolveConversationLinkedTasks(options: {
  readonly thread?: ProjectT3Thread | undefined;
  readonly messages?: readonly T3ThreadMessage[] | undefined;
  readonly pendingRef?: string | undefined;
  readonly resolveMention?: MentionResolver | undefined;
}): ConversationLinkedTask[] {
  return collectLinkedTaskCodes(options).map((code) => {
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
