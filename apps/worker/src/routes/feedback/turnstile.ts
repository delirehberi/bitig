// ---------------------------------------------------------------------------
// Turnstile Siteverify (#BIT-178)
// ---------------------------------------------------------------------------

const TURNSTILE_SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TURNSTILE_TOKEN_MAX = 2048;

export type TurnstileFetchFn = typeof fetch;

let activeTurnstileFetch: TurnstileFetchFn | undefined;

/**
 * Registers or clears a custom `fetch` implementation for Turnstile `siteverify` in tests.
 */
export function setTurnstileFetch(fn?: TurnstileFetchFn): void {
  activeTurnstileFetch = fn;
}

function isSiteverifySuccess(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    "success" in data &&
    (data as { success?: unknown }).success === true
  );
}

export async function verifyTurnstileToken(params: {
  readonly secretKey: string;
  readonly token: string;
  readonly remoteIp: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<boolean> {
  const trimmedToken = params.token.trim();
  if (trimmedToken.length === 0 || trimmedToken.length > TURNSTILE_TOKEN_MAX) {
    return false;
  }

  const fetchImpl = activeTurnstileFetch ?? globalThis.fetch;
  const body = new URLSearchParams({
    secret: params.secretKey,
    response: trimmedToken,
    remoteip: params.remoteIp,
  });

  try {
    const res = await fetchImpl(TURNSTILE_SITEVERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      ...(params.signal ? { signal: params.signal } : {}),
    });
    if (!res.ok) {
      return false;
    }
    const data: unknown = await res.json();
    return isSiteverifySuccess(data);
  } catch {
    return false;
  }
}
