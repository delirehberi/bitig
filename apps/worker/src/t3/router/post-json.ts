import { redactSecret } from "./redact";
import type { RunProfileSuggestionFailure } from "./types";

/** Maximum characters of an error response body kept in the `http_error` log detail. */
const HTTP_ERROR_DETAIL_MAX = 300;

interface RouterPost {
  readonly fetchFn: typeof fetch;
  readonly url: string;
  readonly apiToken: string;
  readonly body: unknown;
  readonly timeoutMs: number;
  readonly signal: AbortSignal | undefined;
}

export type RouterPostResult =
  | { readonly ok: true; readonly json: unknown }
  | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };

async function httpFailure(response: Response, apiToken: string): Promise<RunProfileSuggestionFailure> {
  // Redact before truncating so a token cut at the boundary cannot survive.
  const detail = redactSecret((await response.text().catch(() => "")).trim(), apiToken).slice(
    0,
    HTTP_ERROR_DETAIL_MAX,
  );
  return { reason: "http_error", status: response.status, ...(detail ? { detail } : {}) };
}

/**
 * Sends the request and reads its JSON. Timeouts and external aborts surface as fetch or body-read
 * rejections, so `interruption` classifies those before the generic failures apply.
 */
async function sendAndRead(
  post: RouterPost,
  signal: AbortSignal,
  interruption: () => RunProfileSuggestionFailure | undefined,
): Promise<RouterPostResult> {
  let response: Response;
  try {
    response = await post.fetchFn(post.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${post.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(post.body),
      signal,
    });
  } catch {
    return { ok: false, failure: interruption() ?? { reason: "network_error" } };
  }

  if (!response.ok) {
    return { ok: false, failure: await httpFailure(response, post.apiToken) };
  }

  try {
    return { ok: true, json: await response.json() };
  } catch {
    return { ok: false, failure: interruption() ?? { reason: "bad_response_shape" } };
  }
}

/** POSTs one JSON body to the router with the token, the timeout and the caller's abort signal. */
export async function postRouterJson(post: RouterPost): Promise<RouterPostResult> {
  const { signal } = post;
  if (signal?.aborted) {
    return { ok: false, failure: { reason: "aborted" } };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error("AI router request timed out"));
  }, post.timeoutMs);
  const onExternalAbort = () => {
    controller.abort(signal?.reason);
  };
  signal?.addEventListener("abort", onExternalAbort, { once: true });

  try {
    return await sendAndRead(post, controller.signal, () => {
      if (timedOut) return { reason: "timeout" };
      return signal?.aborted ? { reason: "aborted" } : undefined;
    });
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener("abort", onExternalAbort);
  }
}
