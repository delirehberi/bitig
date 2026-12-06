import type { ContentfulStatusCode } from "hono/utils/http-status";
import { T3McpError } from "./client/errors";

const HTTP_UNPROCESSABLE = 422;
const HTTP_BAD_GATEWAY = 502;
const HTTP_SERVICE_UNAVAILABLE = 503;
const HTTP_GATEWAY_TIMEOUT = 504;
/** T3's failure code when the caller may not change projects (seen in #BIT-148's probe). */
const T3_CAPABILITY_DENIED = "capability_denied";

export type HostFolderErrorCode =
  | "project_already_mapped"
  | "folder_mapped_to_other_project"
  | "folder_already_registered"
  | "t3_project_shared"
  | "project_busy"
  | "t3_access_denied"
  | "t3_rejected"
  | "host_offline"
  | "host_timeout"
  | "aborted";

export class HostFolderError extends Error {
  override readonly name = "HostFolderError";
  readonly code: HostFolderErrorCode;
  readonly status: ContentfulStatusCode;

  constructor(code: HostFolderErrorCode, status: ContentfulStatusCode, message: string) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * Turns a T3 failure into an error the owner can act on. Anything that is not a T3 error (no
 * connection, expired token, …) is rethrown unchanged; those already carry actionable messages.
 */
export function toHostFolderError(err: unknown, action: string): unknown {
  if (!(err instanceof T3McpError)) return err;
  switch (err.code) {
    case "connection_error":
      return new HostFolderError(
        "host_offline",
        HTTP_SERVICE_UNAVAILABLE,
        `Could not reach the T3 host to ${action}. Check that T3 is running and reachable, then retry.`,
      );
    case "timeout":
      return new HostFolderError(
        "host_timeout",
        HTTP_GATEWAY_TIMEOUT,
        `The T3 host did not answer in time while trying to ${action}. Retry; a retry never registers the folder twice.`,
      );
    case "aborted":
      return new HostFolderError("aborted", HTTP_SERVICE_UNAVAILABLE, `Cancelled before T3 could ${action}.`);
    default:
      break;
  }
  if (err.t3Code === T3_CAPABILITY_DENIED) {
    return new HostFolderError(
      "t3_access_denied",
      HTTP_BAD_GATEWAY,
      `T3 refused to ${action}: Bitig's connection may not change projects. Reconnect the T3 host with full access in Settings, then retry.`,
    );
  }
  return new HostFolderError(
    "t3_rejected",
    HTTP_UNPROCESSABLE,
    `T3 could not ${action}: ${err.t3Message ?? err.message}`,
  );
}
