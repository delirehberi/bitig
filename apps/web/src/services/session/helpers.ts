import type { User, UserOrganisationMembership } from "@bitig/core";

export const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_CONFLICT = 409;
const HTTP_TOO_MANY_REQUESTS = 429;
export const HTTP_SERVICE_UNAVAILABLE = 503;

/* The X-Bitig-Request header matches ApiStorage, marking these as script requests rather than form posts. */
export const BASE_HEADERS = { Accept: "application/json", "X-Bitig-Request": "true" } as const;

export interface AuthPayload {
  readonly user: string;
  readonly profile?: User;
  readonly memberships?: UserOrganisationMembership[];
  readonly needsOnboarding?: boolean;
  readonly isNewUser?: boolean;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function buildAuthPayload(obj: Record<string, unknown> & { user: string }): AuthPayload {
  return {
    user: obj.user,
    ...(isObjectRecord(obj.profile) ? { profile: obj.profile as unknown as User } : {}),
    ...(Array.isArray(obj.memberships) ? { memberships: obj.memberships as UserOrganisationMembership[] } : {}),
    ...(typeof obj.needsOnboarding === "boolean" ? { needsOnboarding: obj.needsOnboarding } : {}),
    ...(typeof obj.isNewUser === "boolean" ? { isNewUser: obj.isNewUser } : {}),
  };
}

export async function readAuthPayload(response: Response): Promise<AuthPayload | null> {
  try {
    const body = (await response.json()) as unknown;
    if (isObjectRecord(body) && typeof body.user === "string") {
      return buildAuthPayload(body as Record<string, unknown> & { user: string });
    }
  } catch {
    // Fall through: an unreadable body is treated like a missing user.
  }
  return null;
}

export function parseAuthMeBody(body: unknown): {
  readonly profile: User;
  readonly memberships: UserOrganisationMembership[];
  readonly needsOnboarding: boolean;
} | null {
  if (!isObjectRecord(body) || !isObjectRecord(body.user) || !Array.isArray(body.memberships)) {
    return null;
  }
  const memberships = body.memberships as UserOrganisationMembership[];
  const needsOnboarding = typeof body.needsOnboarding === "boolean" ? body.needsOnboarding : memberships.length === 0;
  return { profile: body.user as unknown as User, memberships, needsOnboarding };
}

export async function readErrorDetails(
  response: Response,
): Promise<{ readonly message: string | null; readonly errorCode: string | null }> {
  try {
    const body = (await response.json()) as unknown;
    if (isObjectRecord(body)) {
      return {
        message: typeof body.message === "string" ? body.message : null,
        errorCode: typeof body.error === "string" ? body.error : null,
      };
    }
  } catch {
    // Fall through
  }
  return { message: null, errorCode: null };
}

export async function postJson(path: string, body: unknown): Promise<Response | null> {
  try {
    return await fetch(path, {
      method: "POST",
      headers: { ...BASE_HEADERS, "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify(body),
    });
  } catch {
    return null;
  }
}

export function mapRegistrationError(
  status: number,
  message: string | null,
  errorCode: string | null,
): { readonly ok: false; readonly error: string; readonly field?: string | undefined } {
  if (status === HTTP_CONFLICT || errorCode === "username_taken") {
    return { ok: false, error: message ?? "That username is already taken.", field: "username" };
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return { ok: false, error: message ?? "Too many requests. Please wait a few minutes and try again." };
  }
  if (status === HTTP_SERVICE_UNAVAILABLE) {
    return { ok: false, error: message ?? "Registration is not configured on this Worker." };
  }
  return { ok: false, error: message ?? `Registration failed (HTTP ${String(status)})` };
}

const VERIFY_FALLBACK_BY_STATUS: Readonly<Record<number, string>> = {
  [HTTP_UNAUTHORIZED]: "Invalid or expired verification code.",
  [HTTP_FORBIDDEN]: "This account has been disabled.",
};

export function mapVerifyError(
  status: number,
  message: string | null,
  errorCode: string | null,
): { readonly ok: false; readonly error: string; readonly field?: string | undefined } {
  if (status === HTTP_CONFLICT || errorCode === "username_taken") {
    return { ok: false, error: message ?? "That username is already taken.", field: "username" };
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return { ok: false, error: "Too many failed attempts. Try again later." };
  }
  const knownFallback = VERIFY_FALLBACK_BY_STATUS[status];
  if (knownFallback !== undefined) {
    return { ok: false, error: message ?? knownFallback };
  }
  return { ok: false, error: message ?? `Verification failed (HTTP ${String(status)})` };
}

export function mapNostrError(status: number, message: string | null): { readonly ok: false; readonly error: string } {
  if (status === HTTP_UNAUTHORIZED) {
    return { ok: false, error: "The Nostr signature was rejected or the sign-in challenge expired. Try again." };
  }
  if (status === HTTP_TOO_MANY_REQUESTS) {
    return { ok: false, error: "Too many failed attempts. Try again later." };
  }
  if (status === HTTP_SERVICE_UNAVAILABLE) {
    return { ok: false, error: message ?? "Nostr sign-in is not configured on this Worker." };
  }
  return { ok: false, error: `Sign-in failed (HTTP ${String(status)})` };
}
