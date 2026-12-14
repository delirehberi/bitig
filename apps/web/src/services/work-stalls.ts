import type { WorkStall, WorkStallAction } from "@bitig/core";

/**
 * REST client for open stalled work and person actions (#BIT-457).
 * Consumes `GET /api/work-stalls` and `POST /api/work-stalls/:id/{restart,skip,remove}` from #BIT-456.
 */

export interface WorkStallView extends WorkStall {
  readonly actions: readonly WorkStallAction[];
  readonly taskCode?: string | undefined;
  readonly taskTitle?: string | undefined;
}

const BASE_HEADERS = {
  Accept: "application/json",
  "Content-Type": "application/json",
  "X-Bitig-Request": "true",
} as const;

const ACTIVE_ORG_STORAGE_KEY = "bitig:active-org";
const STALLS_PATH = "/api/work-stalls";

export class WorkStallApiError extends Error {
  override readonly name = "WorkStallApiError";
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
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

function isWorkStallView(value: unknown): value is WorkStallView {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.subject === "string" &&
    typeof value.subjectId === "string" &&
    typeof value.code === "string" &&
    typeof value.reason === "string" &&
    Array.isArray(value.actions)
  );
}

function isWorkStallList(value: unknown): value is WorkStallView[] {
  return Array.isArray(value) && value.every(isWorkStallView);
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

async function toApiError(response: Response, fallback: string): Promise<WorkStallApiError> {
  const statusMessage = `${fallback} (HTTP ${String(response.status)})`;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return new WorkStallApiError(response.status, statusMessage);
  }
  if (!isRecord(body)) return new WorkStallApiError(response.status, statusMessage);
  const message = nonBlank(body.message) ?? statusMessage;
  const code = nonBlank(body.error);
  return new WorkStallApiError(response.status, message, code);
}

interface SendOptions<T> {
  readonly method: "GET" | "POST";
  readonly path: string;
  readonly fallback: string;
  readonly guard: (body: unknown) => body is T;
  readonly payload?: unknown;
  readonly signal?: AbortSignal | undefined;
}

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
  if (!guard(body)) throw new WorkStallApiError(response.status, `${fallback}: unexpected response`);
  return body;
}

/** Lists all currently open stalls for the active organisation, oldest first. */
export function fetchWorkStalls(signal?: AbortSignal): Promise<WorkStallView[]> {
  return send({
    method: "GET",
    path: STALLS_PATH,
    fallback: "Could not load stalled work",
    guard: isWorkStallList,
    signal,
  });
}

const ACTION_FALLBACKS: Readonly<Record<WorkStallAction, string>> = {
  restart: "Could not restart the stalled work",
  skip: "Could not skip the stalled task",
  remove: "Could not remove the stalled task from the queue",
};

/** Applies a person-triggered stall action (`restart`, `skip`, or `remove`). */
export function actOnWorkStall(stallId: string, action: WorkStallAction): Promise<WorkStallView> {
  return send({
    method: "POST",
    path: `${STALLS_PATH}/${encodeURIComponent(stallId)}/${action}`,
    fallback: ACTION_FALLBACKS[action],
    guard: isWorkStallView,
    payload: {},
  });
}
