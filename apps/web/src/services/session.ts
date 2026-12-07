/**
 * Client for the Worker's dashboard sign-in routes (apps/worker/src/routes/session.ts).
 * The session lives in an HttpOnly cookie, so the browser sends it on every
 * same-origin request and no credential is ever readable from JavaScript.
 */
import type { User, UserOrganisationMembership } from "@bitig/core";
import {
  BASE_HEADERS,
  HTTP_SERVICE_UNAVAILABLE,
  HTTP_UNAUTHORIZED,
  mapNostrError,
  mapRegistrationError,
  mapVerifyError,
  parseAuthMeBody,
  postJson,
  readAuthPayload,
  readErrorDetails,
  type AuthPayload,
} from "./session/helpers";

const SESSION_PATH = "/api/auth/session";
const ME_PATH = "/api/auth/me";
const CODE_PATH = "/api/auth/code";
const REGISTER_PATH = "/api/auth/register";
const VERIFY_PATH = "/api/auth/verify";
const PASSWORD_LOGIN_PATH = "/api/auth/login";
const CHALLENGE_PATH = "/api/auth/challenge";
const NOSTR_LOGIN_PATH = "/api/auth/nostr";
const LOGOUT_PATH = "/api/auth/logout";
const OFFLINE_ERROR = "Could not reach the Worker. Check your connection and try again.";

export type SessionCheck =
  | {
      readonly kind: "signed_in";
      readonly user: string;
      readonly profile?: User | undefined;
      readonly memberships?: readonly UserOrganisationMembership[] | undefined;
      readonly needsOnboarding?: boolean | undefined;
    }
  | { readonly kind: "signed_out" }
  /** The Worker could not be asked (offline, 5xx); the caller decides what to show. */
  | { readonly kind: "unknown" };

export type LoginResult =
  | {
      readonly ok: true;
      readonly user: string;
      readonly profile?: User | undefined;
      readonly memberships?: readonly UserOrganisationMembership[] | undefined;
      readonly needsOnboarding?: boolean | undefined;
      readonly isNewUser?: boolean | undefined;
    }
  | { readonly ok: false; readonly error: string; readonly field?: string | undefined };

export type CodeSendResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: string; readonly field?: string | undefined };

export async function fetchAuthMe(signal?: AbortSignal): Promise<{
  readonly profile: User;
  readonly memberships: UserOrganisationMembership[];
  readonly needsOnboarding: boolean;
} | null> {
  try {
    const response = await fetch(ME_PATH, {
      headers: BASE_HEADERS,
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) return null;
    return parseAuthMeBody((await response.json()) as unknown);
  } catch {
    // Ignore when /api/auth/me is not mocked in unit tests
    return null;
  }
}

function mergeSessionExtras(
  payload: AuthPayload,
  me: Awaited<ReturnType<typeof fetchAuthMe>>,
): Omit<Extract<SessionCheck, { readonly kind: "signed_in" }>, "kind" | "user"> {
  if (me) {
    return { profile: me.profile, memberships: me.memberships, needsOnboarding: me.needsOnboarding };
  }
  return {
    ...(payload.profile ? { profile: payload.profile } : {}),
    ...(payload.memberships ? { memberships: payload.memberships } : {}),
    ...(payload.needsOnboarding !== undefined ? { needsOnboarding: payload.needsOnboarding } : {}),
  };
}

export async function checkSession(signal?: AbortSignal): Promise<SessionCheck> {
  let response: Response;
  try {
    response = await fetch(SESSION_PATH, {
      headers: BASE_HEADERS,
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "unknown" };
  }
  if (response.status === HTTP_UNAUTHORIZED) return { kind: "signed_out" };
  if (!response.ok) return { kind: "unknown" };
  const payload = await readAuthPayload(response);
  if (!payload) return { kind: "unknown" };

  const me = await fetchAuthMe(signal);
  return { kind: "signed_in", user: payload.user, ...mergeSessionExtras(payload, me) };
}

interface NostrProvider {
  signEvent(event: {
    readonly kind: number;
    readonly created_at: number;
    readonly content: string;
    readonly tags: string[][];
  }): Promise<unknown>;
}

interface ChallengeResponse {
  readonly event: {
    readonly kind: number;
    readonly created_at: number;
    readonly content: string;
    readonly tags: string[][];
  };
}

export async function requestSignInCode(email: string): Promise<CodeSendResult> {
  const response = await postJson(CODE_PATH, { email });
  if (!response) return { ok: false, error: OFFLINE_ERROR };
  if (response.ok) return { ok: true };
  const { message } = await readErrorDetails(response);
  if (response.status === 429) {
    return { ok: false, error: message ?? "Too many requests. Please wait a few minutes and try again." };
  }
  if (response.status === HTTP_SERVICE_UNAVAILABLE) {
    return { ok: false, error: message ?? "Email sign-in is not configured on this Worker." };
  }
  return { ok: false, error: message ?? `Could not send verification code (HTTP ${String(response.status)})` };
}

export async function requestRegistrationCode(input: {
  readonly email: string;
  readonly username: string;
  readonly displayName: string;
  readonly inviteToken?: string | undefined;
  readonly organisationName?: string | undefined;
}): Promise<CodeSendResult> {
  const response = await postJson(REGISTER_PATH, input);
  if (!response) return { ok: false, error: OFFLINE_ERROR };
  if (response.ok) return { ok: true };
  const { message, errorCode } = await readErrorDetails(response);
  return mapRegistrationError(response.status, message, errorCode);
}

function toSignedInResult(payload: AuthPayload): LoginResult {
  return {
    ok: true,
    user: payload.user,
    ...(payload.profile ? { profile: payload.profile } : {}),
    ...(payload.memberships ? { memberships: payload.memberships } : {}),
    ...(payload.needsOnboarding !== undefined ? { needsOnboarding: payload.needsOnboarding } : {}),
    ...(payload.isNewUser !== undefined ? { isNewUser: payload.isNewUser } : {}),
  };
}

export async function verifyAuthCode(input: {
  readonly email: string;
  readonly code: string;
  readonly inviteToken?: string | undefined;
  readonly organisationName?: string | undefined;
}): Promise<LoginResult> {
  const response = await postJson(VERIFY_PATH, input);
  if (!response) return { ok: false, error: OFFLINE_ERROR };
  if (response.ok) {
    const payload = await readAuthPayload(response);
    return payload ? toSignedInResult(payload) : { ok: false, error: "Unexpected response from the Worker" };
  }
  const { message, errorCode } = await readErrorDetails(response);
  return mapVerifyError(response.status, message, errorCode);
}

export async function loginWithPassword(username: string, password: string): Promise<LoginResult> {
  const response = await postJson(PASSWORD_LOGIN_PATH, { username, password });
  if (!response) return { ok: false, error: OFFLINE_ERROR };
  if (response.ok) {
    const payload = await readAuthPayload(response);
    return payload ? { ok: true, user: payload.user } : { ok: false, error: "Unexpected response from the Worker" };
  }
  const { message } = await readErrorDetails(response);
  if (response.status === HTTP_UNAUTHORIZED) return { ok: false, error: "Invalid username or password" };
  if (response.status === 429) return { ok: false, error: "Too many failed attempts. Try again later." };
  if (response.status === HTTP_SERVICE_UNAVAILABLE) {
    return { ok: false, error: message ?? "Password sign-in is not configured on this Worker." };
  }
  return { ok: false, error: `Sign-in failed (HTTP ${String(response.status)})` };
}

async function performNostrHandshake(provider: NostrProvider): Promise<Response | LoginResult> {
  try {
    const challenge = await fetch(CHALLENGE_PATH, {
      method: "POST",
      headers: BASE_HEADERS,
      credentials: "same-origin",
    });
    if (!challenge.ok) {
      const { message } = await readErrorDetails(challenge);
      return { ok: false, error: message ?? `Could not create sign-in challenge (HTTP ${String(challenge.status)})` };
    }
    const body = (await challenge.json()) as ChallengeResponse;
    const signedEvent = await provider.signEvent(body.event);
    const response = await postJson(NOSTR_LOGIN_PATH, signedEvent);
    if (!response) throw new Error("offline");
    return response;
  } catch {
    return { ok: false, error: "Nostr sign-in failed. Check your extension and connection, then try again." };
  }
}

export async function loginWithNostr(): Promise<LoginResult> {
  const provider = (globalThis as unknown as { nostr?: NostrProvider }).nostr;
  if (!provider) return { ok: false, error: "Install or enable a NIP-07 Nostr extension to sign in." };
  const outcome = await performNostrHandshake(provider);
  if (!(outcome instanceof Response)) return outcome;

  if (outcome.ok) {
    const payload = await readAuthPayload(outcome);
    if (!payload) return { ok: false, error: "Unexpected response from the Worker" };
    return {
      ok: true,
      user: payload.user,
      ...(payload.isNewUser !== undefined ? { isNewUser: payload.isNewUser } : {}),
    };
  }
  const { message } = await readErrorDetails(outcome);
  return mapNostrError(outcome.status, message);
}

export async function logout(): Promise<void> {
  try {
    await fetch(LOGOUT_PATH, { method: "POST", headers: BASE_HEADERS, credentials: "same-origin" });
  } catch (error) {
    // The cookie may outlive a failed request; the UI still signs out locally.
    console.warn("sign-out request failed", error);
  }
}
