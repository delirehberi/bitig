/**
 * Client for the Worker's GET /api/version endpoint: the commit and build ID of the running Worker.
 */

export const BUILD_INFO_PATH = "/api/version";
export const BUILD_INFO_TIMEOUT_MS = 5_000;

export interface BuildInfo {
  readonly version: string;
  readonly commit: string;
  readonly dirty: boolean;
  readonly buildId: string;
  readonly builtAt: string;
}

export class BuildInfoError extends Error {
  override readonly name = "BuildInfoError";
}

function isBuildInfo(value: unknown): value is BuildInfo {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.version === "string" &&
    typeof record.commit === "string" &&
    typeof record.dirty === "boolean" &&
    typeof record.buildId === "string" &&
    typeof record.builtAt === "string"
  );
}

export async function fetchBuildInfo(
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
): Promise<BuildInfo> {
  const combined = AbortSignal.any([signal, AbortSignal.timeout(BUILD_INFO_TIMEOUT_MS)]);

  let response: Response;
  try {
    response = await fetchImpl(BUILD_INFO_PATH, {
      signal: combined,
      headers: { Accept: "application/json" },
    });
  } catch (error: unknown) {
    // Let the caller's own cancellation propagate untouched.
    if (signal.aborted) throw error;
    throw new BuildInfoError("worker did not respond", { cause: error });
  }

  if (!response.ok) {
    throw new BuildInfoError(`worker answered ${String(response.status)}`);
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch (error: unknown) {
    throw new BuildInfoError("worker sent an unreadable build response", { cause: error });
  }

  if (!isBuildInfo(body)) {
    throw new BuildInfoError("worker sent an unexpected build response");
  }
  return body;
}
