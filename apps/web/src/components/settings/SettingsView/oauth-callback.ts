import { T3HostKindSchema } from "@bitig/core";
import { trackEvent } from "../../../services/analytics";

const T3_STATUS_PARAM = "t3";
const T3_ACTION_PARAM = "t3_action";
const T3_KIND_PARAM = "t3_kind";
const T3_REASON_PARAM = "reason";
const T3_CALLBACK_PARAMS: readonly string[] = [T3_STATUS_PARAM, T3_ACTION_PARAM, T3_KIND_PARAM, T3_REASON_PARAM];
const T3_STATUS_CONNECTED = "connected";
const T3_STATUS_ERROR = "error";

export function initialCallbackError(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get(T3_STATUS_PARAM) === T3_STATUS_ERROR
    ? (params.get(T3_REASON_PARAM) ?? "T3 OAuth authorization failed.")
    : null;
}

export function initialCallbackBanner(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get(T3_STATUS_PARAM) === T3_STATUS_CONNECTED ? "Connected to T3 Code host." : null;
}

function trackCallbackOutcome(status: string, params: URLSearchParams): void {
  if (status === T3_STATUS_ERROR) {
    trackEvent("host_connect_failed", { stage: "callback" });
    return;
  }
  if (status !== T3_STATUS_CONNECTED) return;
  const kind = T3HostKindSchema.safeParse(params.get(T3_KIND_PARAM));
  const action = params.get(T3_ACTION_PARAM);
  if (kind.success && (action === "new" || action === "reauth")) {
    trackEvent("host_connected", { host_kind: kind.data, action });
  }
}

/**
 * Tracks the outcome of a T3 OAuth callback, then strips its params from the URL. Stripping is what
 * makes a refresh of `/settings?t3=connected` count once. Only fixed enum values reach analytics:
 * the raw `reason` text and host URLs are never sent.
 */
export function consumeT3CallbackParams(): void {
  const params = new URLSearchParams(window.location.search);
  const status = params.get(T3_STATUS_PARAM);
  if (status === null) return;
  trackCallbackOutcome(status, params);
  for (const name of T3_CALLBACK_PARAMS) {
    params.delete(name);
  }
  const query = params.toString();
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
  );
}
