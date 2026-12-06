const BASE_HEADERS = {
  Accept: "application/json",
  "X-Bitig-Request": "true",
} as const;

const ACTIVE_ORG_STORAGE_KEY = "bitig:active-org";
const HTTP_NO_CONTENT = 204;

/** A validation issue as returned in `details` by the worker's `validation_error` responses. */
export interface ApiIssue {
  readonly message: string;
  readonly path: readonly (string | number)[];
}

export class RunOrchestrationApiError extends Error {
  override readonly name = "RunOrchestrationApiError";
  readonly status: number;
  readonly issues: readonly ApiIssue[];

  constructor(status: number, message: string, issues: readonly ApiIssue[] = []) {
    super(message);
    this.status = status;
    this.issues = issues;
  }

  /** True when the server refused to remove a level that tasks or projects still use. */
  get needsReplacementLevel(): boolean {
    return this.issues.some((issue) => issue.path.includes("replacementKey"));
  }
}

/** Task-scoped calls carry the active organisation like the rest of the T3 client; org-scoped calls name it in the path. */
function headers(withActiveOrg: boolean, json: boolean): Record<string, string> {
  const result: Record<string, string> = { ...BASE_HEADERS };
  if (json) result["Content-Type"] = "application/json";
  if (!withActiveOrg || typeof window === "undefined") return result;
  try {
    const org = window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
    if (org) result["X-Bitig-Org"] = org;
  } catch (err) {
    console.warn("Could not read the active organisation", err);
  }
  return result;
}

function readIssues(details: unknown): ApiIssue[] {
  if (!Array.isArray(details)) return [];
  return details.flatMap((raw: unknown) => {
    if (!raw || typeof raw !== "object") return [];
    const { message, path } = raw as { message?: unknown; path?: unknown };
    if (typeof message !== "string") return [];
    const safePath = Array.isArray(path)
      ? path.filter((p): p is string | number => typeof p === "string" || typeof p === "number")
      : [];
    return [{ message, path: safePath }];
  });
}

function nonBlank(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

async function toApiError(response: Response, fallback: string): Promise<RunOrchestrationApiError> {
  const statusFallback = `${fallback} (HTTP ${String(response.status)})`;
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    // Not JSON: report the plain HTTP status instead.
    return new RunOrchestrationApiError(response.status, statusFallback);
  }
  const rec = isRecord(body) ? body : {};
  const issues = readIssues(rec.details);
  const message = nonBlank(rec.message) ?? nonBlank(issues[0]?.message) ?? nonBlank(rec.error) ?? statusFallback;
  return new RunOrchestrationApiError(response.status, message, issues);
}

/** Checks a response body's shape, so an unexpected answer fails as an error instead of breaking a view. */
export type Guard<T> = (body: unknown) => body is T;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export interface RequestOptions {
  readonly method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly body?: unknown;
  readonly signal?: AbortSignal | undefined;
  readonly withActiveOrg: boolean;
  readonly fallback: string;
}

export async function request<T>(path: string, options: RequestOptions, guard: Guard<T>): Promise<T> {
  const hasBody = options.body !== undefined;
  const response = await fetch(path, {
    method: options.method ?? "GET",
    headers: headers(options.withActiveOrg, hasBody),
    credentials: "same-origin",
    ...(hasBody ? { body: JSON.stringify(options.body) } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  if (!response.ok) {
    throw await toApiError(response, options.fallback);
  }
  const body: unknown = response.status === HTTP_NO_CONTENT ? undefined : await response.json();
  if (!guard(body)) {
    throw new RunOrchestrationApiError(response.status, `${options.fallback}: unexpected response`);
  }
  return body;
}

export function orgPath(orgIdOrSlug: string, suffix: string): string {
  return `/api/orgs/${encodeURIComponent(orgIdOrSlug)}/${suffix}`;
}
