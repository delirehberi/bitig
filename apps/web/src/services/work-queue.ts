import type {
  ConfirmWorkQueueInput,
  PlanWorkQueueInput,
  WorkQueueConfirmResult,
  WorkQueueEntryView,
  WorkQueuePlanView,
  WorkQueueView,
} from "./work-queue-types";

export type {
  ConfirmWorkQueueInput,
  PlanWorkQueueInput,
  WorkQueueConfirmResult,
  WorkQueueEntryView,
  WorkQueueFallbackStatus,
  WorkQueueParseView,
  WorkQueuePlanLane,
  WorkQueuePlanRow,
  WorkQueuePlanView,
  WorkQueuePlanWave,
  WorkQueueRoutingSummary,
  WorkQueueRunChoice,
  WorkQueueRunOverride,
  WorkQueueUmbrellaView,
  WorkQueueView,
} from "./work-queue-types";

/**
 * REST client for the work queue (#BIT-202): plan a prompt into a preview, then confirm it into a
 * queue. The view types mirror what the worker's work queue service returns.
 */

const BASE_HEADERS = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "X-Bitig-Request": "true",
} as const;

const ACTIVE_ORG_STORAGE_KEY = "bitig:active-org";
const PLAN_PATH = "/api/work-queue/plan";
const CONFIRM_PATH = "/api/work-queue";
const NOTHING_TO_QUEUE_ERROR = "nothing_to_queue";

export class WorkQueueApiError extends Error {
  override readonly name = "WorkQueueApiError";
  readonly status: number;
  /** The server's fresh plan, sent when a confirm found nothing left to queue. */
  readonly plan: WorkQueuePlanView | undefined;

  constructor(status: number, message: string, plan?: WorkQueuePlanView) {
    super(message);
    this.status = status;
    this.plan = plan;
  }
}

function requestHeaders(): Record<string, string> {
  const result: Record<string, string> = { ...BASE_HEADERS };
  if (typeof window === "undefined") return result;
  try {
    const org = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
    if (org) result["X-Bitig-Org"] = org;
  } catch (err) {
    console.warn("Could not read the active organisation", err);
  }
  return result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks the parts of a plan the preview reads, so an unexpected answer fails as an error instead of breaking the view. */
function isPlanView(body: unknown): body is WorkQueuePlanView {
  if (!isRecord(body)) return false;
  const { parse, rows, lanes, routing } = body;
  return (
    isRecord(parse) &&
    Array.isArray(parse.items) &&
    Array.isArray(parse.unknownKeys) &&
    Array.isArray(parse.unparsed) &&
    Array.isArray(parse.warnings) &&
    Array.isArray(rows) &&
    Array.isArray(lanes) &&
    isRecord(routing)
  );
}

function isConfirmResult(body: unknown): body is WorkQueueConfirmResult {
  return (
    isRecord(body) &&
    isRecord(body.queue) &&
    Array.isArray(body.queue.entries) &&
    Array.isArray(body.umbrellas) &&
    Array.isArray(body.approved) &&
    isPlanView(body.plan)
  );
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

async function toApiError(response: Response, fallback: string): Promise<WorkQueueApiError> {
  const statusMessage = `${fallback} (HTTP ${String(response.status)})`;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Not JSON: report the plain HTTP status instead.
    return new WorkQueueApiError(response.status, statusMessage);
  }
  if (!isRecord(body)) return new WorkQueueApiError(response.status, statusMessage);
  const firstIssue = Array.isArray(body.details) ? (body.details as unknown[]).find(isRecord) : undefined;
  const message =
    nonBlank(body.message) ??
    nonBlank(firstIssue?.message) ??
    // `nothing_to_queue` always carries a message; other codes are not written for people.
    statusMessage;
  const plan = body.error === NOTHING_TO_QUEUE_ERROR && isPlanView(body.plan) ? body.plan : undefined;
  return new WorkQueueApiError(response.status, message, plan);
}

interface PostOptions<T> {
  readonly path: string;
  readonly payload: unknown;
  readonly fallback: string;
  readonly guard: (body: unknown) => body is T;
  readonly signal?: AbortSignal | undefined;
}

async function post<T>(options: PostOptions<T>): Promise<T> {
  const { path, payload, fallback, guard, signal } = options;
  const response = await fetch(path, {
    method: "POST",
    headers: requestHeaders(),
    credentials: "same-origin",
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw await toApiError(response, fallback);
  const body: unknown = await response.json();
  if (!guard(body)) throw new WorkQueueApiError(response.status, `${fallback}: unexpected response`);
  return body;
}

/** Builds the plan preview for a prompt, or for an edited code list. Nothing is queued. */
export function planWorkQueue(input: PlanWorkQueueInput, signal?: AbortSignal): Promise<WorkQueuePlanView> {
  return post({
    path: PLAN_PATH,
    payload: { prompt: input.prompt, ...(input.items ? { items: input.items } : {}) },
    fallback: "Could not plan the work queue",
    guard: isPlanView,
    signal,
  });
}

/** Queues the listed tasks, approving the ticked ones and saving run overrides as `manual` profiles. */
export function confirmWorkQueue(input: ConfirmWorkQueueInput, signal?: AbortSignal): Promise<WorkQueueConfirmResult> {
  return post({
    path: CONFIRM_PATH,
    payload: { prompt: input.prompt, items: input.items, approvals: input.approvals, overrides: input.overrides },
    fallback: "Could not queue the tasks",
    guard: isConfirmResult,
    signal,
  });
}

const QUEUES_PATH = "/api/work-queues";
/** The worker's query flag that adds finished and cancelled queues to the list. */
const INCLUDE_CLOSED_QUERY = "all=true";
const ITEMS_PATH = "/api/work-queue-items";

function isQueueView(value: unknown): value is WorkQueueView {
  return (
    isRecord(value) && typeof value.id === "string" && typeof value.state === "string" && Array.isArray(value.entries)
  );
}

function isEntryView(value: unknown): value is WorkQueueEntryView {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.queueId === "string" &&
    typeof value.state === "string"
  );
}

function isQueueList(body: unknown): body is WorkQueueView[] {
  return Array.isArray(body) && body.every(isQueueView);
}

interface SendOptions<T> {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly fallback: string;
  readonly guard: (body: unknown) => body is T;
  readonly payload?: unknown;
  readonly signal?: AbortSignal | undefined;
}

/** Calls one of the queue endpoints and checks the answer. */
async function send<T>(options: SendOptions<T>): Promise<T> {
  const { method, path, fallback, guard, payload, signal } = options;
  const response = await fetch(path, {
    method,
    headers: requestHeaders(),
    credentials: "same-origin",
    ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok) throw await toApiError(response, fallback);
  const body: unknown = await response.json();
  if (!guard(body)) throw new WorkQueueApiError(response.status, `${fallback}: unexpected response`);
  return body;
}

/** Open work queues (planning, active, paused) with their entries, for the dashboard panel. */
export function fetchWorkQueues(signal?: AbortSignal): Promise<WorkQueueView[]> {
  return send({
    method: "GET",
    path: QUEUES_PATH,
    fallback: "Could not load the work queues",
    guard: isQueueList,
    signal,
  });
}

/** Every work queue, finished and cancelled ones included (`?all=true`), for the Queue page history. */
export function fetchAllWorkQueues(signal?: AbortSignal): Promise<WorkQueueView[]> {
  return send({
    method: "GET",
    path: `${QUEUES_PATH}?${INCLUDE_CLOSED_QUERY}`,
    fallback: "Could not load the work queue history",
    guard: isQueueList,
    signal,
  });
}

/** Pauses an active queue: no new entries start until it is resumed. */
export function pauseWorkQueue(queueId: string): Promise<WorkQueueView> {
  return send({
    method: "POST",
    path: `${QUEUES_PATH}/${encodeURIComponent(queueId)}/pause`,
    fallback: "Could not pause the queue",
    guard: isQueueView,
    payload: {},
  });
}

/** Resumes a paused queue. */
export function resumeWorkQueue(queueId: string): Promise<WorkQueueView> {
  return send({
    method: "POST",
    path: `${QUEUES_PATH}/${encodeURIComponent(queueId)}/resume`,
    fallback: "Could not resume the queue",
    guard: isQueueView,
    payload: {},
  });
}

/** Cancels a queue; unstarted entries are cancelled and running ones finish as they are. */
export function cancelWorkQueue(queueId: string): Promise<WorkQueueView> {
  return send({
    method: "POST",
    path: `${QUEUES_PATH}/${encodeURIComponent(queueId)}/cancel`,
    fallback: "Could not cancel the queue",
    guard: isQueueView,
    payload: {},
  });
}

/** Takes a waiting or ready entry out of its queue. */
export function skipWorkQueueItem(entryId: string): Promise<WorkQueueEntryView> {
  return send({
    method: "POST",
    path: `${ITEMS_PATH}/${encodeURIComponent(entryId)}/skip`,
    fallback: "Could not skip the task",
    guard: isEntryView,
    payload: {},
  });
}

/** Re-queues a failed, skipped or cancelled entry, optionally on a different run level. */
export function retryWorkQueueItem(entryId: string, level?: string): Promise<WorkQueueEntryView> {
  return send({
    method: "POST",
    path: `${ITEMS_PATH}/${encodeURIComponent(entryId)}/retry`,
    fallback: "Could not retry the task",
    guard: isEntryView,
    payload: level !== undefined ? { level } : {},
  });
}
