import type { T3WorkspaceBusySession } from "@bitig/core";

const BASE_HEADERS = {
  Accept: "application/json",
  "X-Bitig-Request": "true",
} as const;

const WORKSPACE_BUSY_ERROR = "workspace_busy";
const SAFE_LINK_PROTOCOLS: ReadonlySet<string> = new Set(["http:", "https:"]);
const BUSY_SESSION_STATES: ReadonlySet<unknown> = new Set([
  "queued",
  "working",
  "waiting_for_approval",
  "waiting_subagent",
]);

export const HTTP_CONFLICT = 409;

export function baseHeaders(): Record<string, string> {
  try {
    const org = typeof window !== "undefined" ? window.localStorage.getItem("bitig:active-org") : null;
    if (org) {
      return { ...BASE_HEADERS, "X-Bitig-Org": org };
    }
  } catch {
    // ignore storage access errors
  }
  return { ...BASE_HEADERS };
}

export function jsonHeaders(): Record<string, string> {
  return { ...baseHeaders(), "Content-Type": "application/json" };
}

export class T3ApiError extends Error {
  override readonly name = "T3ApiError";
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** A root-checkout launch was refused because another task's T3 session runs there (#BIT-134). */
export class T3WorkspaceBusyApiError extends T3ApiError {
  readonly session: T3WorkspaceBusySession;

  constructor(status: number, message: string, session: T3WorkspaceBusySession) {
    super(status, message);
    this.session = session;
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

/** Only http(s) links are rendered, so a malformed server value cannot become a `javascript:` href. */
function safeLink(value: unknown): string | undefined {
  const raw = optionalString(value);
  if (!raw) return undefined;
  try {
    return SAFE_LINK_PROTOCOLS.has(new URL(raw).protocol) ? raw : undefined;
  } catch {
    return undefined;
  }
}

function isBusySessionState(value: unknown): value is T3WorkspaceBusySession["state"] {
  return BUSY_SESSION_STATES.has(value);
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function buildBusySession(
  threadId: string,
  state: T3WorkspaceBusySession["state"],
  rec: Record<string, unknown>,
): T3WorkspaceBusySession {
  const taskId = optionalString(rec.taskId);
  const taskCode = optionalString(rec.taskCode);
  const title = optionalString(rec.title);
  const link = safeLink(rec.link);
  return {
    threadId,
    state,
    ...(taskId ? { taskId } : {}),
    ...(taskCode ? { taskCode } : {}),
    ...(title ? { title } : {}),
    ...(link ? { link } : {}),
  };
}

/** Reads the busy session from a `409 workspace_busy` body; any other body yields `undefined`. */
export async function readWorkspaceBusySession(response: Response): Promise<T3WorkspaceBusySession | undefined> {
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Not JSON: the caller reports the plain HTTP error instead.
    return undefined;
  }
  if (!isObjectRecord(body) || body.error !== WORKSPACE_BUSY_ERROR || !isObjectRecord(body.session)) {
    return undefined;
  }
  const threadId = optionalString(body.session.threadId);
  const state = body.session.state;
  if (!threadId || !isBusySessionState(state)) {
    return undefined;
  }
  return buildBusySession(threadId, state, body.session);
}

function extractBodyErrorMessage(body: {
  message?: unknown;
  error?: unknown;
  details?: { message?: unknown }[];
}): string | undefined {
  return (
    optionalString(body.message) ??
    optionalString(body.details?.[0]?.message) ??
    optionalString(body.error)
  );
}

export async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = (await response.json()) as {
      message?: unknown;
      error?: unknown;
      details?: { message?: unknown }[];
    };
    const extracted = extractBodyErrorMessage(body);
    if (extracted) return extracted;
  } catch {
    // Fall back to status message
  }
  return `${fallback} (HTTP ${String(response.status)})`;
}

export function hostQueryFor(hostId: string | undefined): string {
  return hostId ? `?hostId=${encodeURIComponent(hostId)}` : "";
}
