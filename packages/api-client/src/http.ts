import {
  NotFoundError,
  StorageError,
  ValidationError,
  throwIfAborted,
  type OperationOptions,
} from "@bitig/core";
import { AuthError } from "./errors";
import type { ApiStorageOptions, AuthConfig, OrgConfig } from "./types";

export const HTTP_OK = 200;
export const HTTP_CREATED = 201;
export const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
export const HTTP_NOT_FOUND = 404;

function withScheme(value: string): string {
  return value.startsWith("Basic ") || value.startsWith("Bearer ") ? value : `Basic ${value}`;
}

async function authHeader(auth: AuthConfig | undefined): Promise<string | undefined> {
  if (!auth) return undefined;
  if (typeof auth === "function") {
    const resolved = await auth();
    return resolved ? withScheme(resolved) : undefined;
  }
  if (typeof auth === "string") return withScheme(auth);
  return `Basic ${btoa(`${auth.username}:${auth.password ?? ""}`)}`;
}

function resolveOrg(org: OrgConfig | undefined): string | undefined {
  if (!org) return undefined;
  const raw = typeof org === "function" ? org() : org;
  const trimmed = raw?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function setIfAbsent(headers: Headers, name: string, value: string | undefined): void {
  if (value && !headers.has(name)) headers.set(name, value);
}

/** Sends requests to the worker's REST API with the configured identity headers. */
export class ApiClient {
  readonly #options: ApiStorageOptions;
  readonly #baseUrl: string;

  constructor(options: ApiStorageOptions) {
    this.#options = options;
    this.#baseUrl = (options.baseUrl ?? "").replace(/\/+$/, "");
  }

  async #headers(init: RequestInit, opts?: OperationOptions): Promise<Headers> {
    const authorization = await authHeader(this.#options.auth);
    const org = resolveOrg(this.#options.org);
    const headers = new Headers(init.headers);
    setIfAbsent(headers, "X-Bitig-Request", "true");
    setIfAbsent(headers, "X-Bitig-Org", org);
    setIfAbsent(headers, "X-Bitig-Actor", opts?.actor);
    setIfAbsent(headers, "Authorization", authorization);
    return headers;
  }

  async request(path: string, init: RequestInit, opts?: OperationOptions): Promise<Response> {
    throwIfAborted(opts?.signal);

    const requestInit: RequestInit = { ...init, headers: await this.#headers(init, opts) };
    if (opts?.signal) {
      requestInit.signal = opts.signal as AbortSignal;
    }

    const fetchFn = this.#options.fetch ?? globalThis.fetch;
    try {
      const response = await fetchFn(`${this.#baseUrl}${path}`, requestInit);
      if (response.status === HTTP_UNAUTHORIZED) this.#options.onUnauthorized?.();
      return response;
    } catch (error) {
      throwIfAborted(opts?.signal);
      throw new StorageError("io", error instanceof Error ? error.message : "Network request failed", {
        cause: error,
      });
    }
  }
}

export function jsonBody(method: "POST" | "PUT" | "PATCH", body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

export async function parseJsonResponse<T>(response: Response): Promise<T> {
  try {
    return (await response.json()) as T;
  } catch (error) {
    throw new StorageError("corrupt", "Failed to parse API response as JSON", { cause: error });
  }
}

export interface ResponseExpectation {
  /** Start of the `StorageError` message, e.g. "Failed to get projects". */
  readonly failure: string;
  /** What a 404 means; without it a 404 is an ordinary failure. */
  readonly notFound?: readonly [entity: ConstructorParameters<typeof NotFoundError>[0], id: string];
  /** Operation named in the `ValidationError` for a 400; without it a 400 is an ordinary failure. */
  readonly invalid?: string;
  /** The only status that counts as success; without it any 2xx does. */
  readonly status?: number | readonly number[];
}

function isExpected(response: Response, status: ResponseExpectation["status"]): boolean {
  if (status === undefined) return response.ok;
  return [status].flat().includes(response.status);
}

/** Throws the error matching an unsuccessful response; resolves when the response is the expected one. */
export async function assertResponse(response: Response, expected: ResponseExpectation): Promise<void> {
  const { failure, notFound, invalid, status } = expected;
  if (isExpected(response, status)) return;
  if (response.status === HTTP_UNAUTHORIZED) throw new AuthError();
  if (response.status === HTTP_NOT_FOUND && notFound) throw new NotFoundError(...notFound);
  if (response.status === HTTP_BAD_REQUEST && invalid !== undefined) {
    const body = await parseJsonResponse<{ details?: readonly [] }>(response);
    throw new ValidationError(invalid, body.details ?? []);
  }
  throw new StorageError("io", `${failure}: HTTP ${response.status.toString()}`);
}

/** Statuses the API uses for a successful create. */
export const CREATED_STATUSES = [HTTP_CREATED, HTTP_OK] as const;
