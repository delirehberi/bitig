import { FEEDBACK_MAX_FILL_MS, FEEDBACK_MIN_FILL_MS } from "@bitig/core";
import type { AppConfig } from "../../config";

// ---------------------------------------------------------------------------
// Cryptographic Helpers: IP HMAC, Body Hash, and Timestamp Signing (#BIT-178)
// ---------------------------------------------------------------------------

const DEFAULT_FEEDBACK_HMAC_FALLBACK = "bitig-default-feedback-hmac-secret";

type FeedbackSecretConfig = Pick<AppConfig, "FEEDBACK_IP_SECRET" | "SESSION_SECRET">;

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}

async function sha256Hex(message: string): Promise<string> {
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(message));
  return bytesToHex(new Uint8Array(digest));
}

/**
 * Resolves the HMAC secret for feedback IP hashing and form timestamps.
 * Uses `FEEDBACK_IP_SECRET` when configured; otherwise derives a domain-separated
 * secret from `SESSION_SECRET` (with a deterministic fallback in local/test envs).
 */
export function resolveFeedbackHmacSecret(config?: FeedbackSecretConfig): string {
  const ipSecret = config ? config.FEEDBACK_IP_SECRET.trim() : "";
  if (ipSecret.length > 0) {
    return ipSecret;
  }
  const sessionSecret = config ? config.SESSION_SECRET.trim() : "";
  if (sessionSecret.length > 0) {
    return `bitig-feedback-ip-hmac:${sessionSecret}`;
  }
  return DEFAULT_FEEDBACK_HMAC_FALLBACK;
}

/**
 * Computes the keyed HMAC-SHA256 hex digest of a submitter IP address.
 * Raw IP addresses are never stored.
 */
export async function computeFeedbackIpHash(
  ip: string,
  config?: FeedbackSecretConfig,
): Promise<string> {
  const secret = resolveFeedbackHmacSecret(config);
  return hmacSha256Hex(secret, `feedback-ip:${ip.trim().toLowerCase()}`);
}

/**
 * Computes a normalized SHA-256 hex digest of a submission's title + body
 * for the 24-hour duplicate guard.
 */
export async function computeFeedbackBodyHash(title: string, body: string): Promise<string> {
  const normalizedTitle = title.trim().replace(/\s+/g, " ").toLowerCase();
  const normalizedBody = body.trim().replace(/\s+/g, " ").toLowerCase();
  return sha256Hex(`${normalizedTitle}\n${normalizedBody}`);
}

/**
 * Signs a form-render timestamp (`ms` since epoch) bound to `publicId`.
 */
export async function signFeedbackTimestamp(
  publicId: string,
  timestampMs: number,
  config?: FeedbackSecretConfig,
): Promise<string> {
  const secret = resolveFeedbackHmacSecret(config);
  return hmacSha256Hex(secret, `feedback-ts:${publicId}:${String(Math.trunc(timestampMs))}`);
}

function normalizeTimestampInput(rawTimestamp: unknown): string {
  if (typeof rawTimestamp === "number") {
    return String(Math.trunc(rawTimestamp));
  }
  return typeof rawTimestamp === "string" ? rawTimestamp.trim() : "";
}

function normalizeSignatureInput(rawSignature: unknown): string {
  return typeof rawSignature === "string" ? rawSignature.trim().toLowerCase() : "";
}

/** Parses a well-formed timestamp/signature pair, or returns `null`. */
function parseSignedTimestamp(
  rawTimestamp: unknown,
  rawSignature: unknown,
): { readonly tsMs: number; readonly sig: string } | null {
  const tsStr = normalizeTimestampInput(rawTimestamp);
  const sig = normalizeSignatureInput(rawSignature);
  if (!/^\d{1,16}$/.test(tsStr) || !/^[0-9a-f]{64}$/.test(sig)) {
    return null;
  }
  const tsMs = Number(tsStr);
  if (!Number.isSafeInteger(tsMs) || tsMs <= 0) {
    return null;
  }
  return { tsMs, sig };
}

/**
 * Verifies the HMAC-signed form timestamp and enforces the minimum (3 s) and
 * maximum (2 h) fill time window.
 */
export async function verifyFeedbackTimestamp(params: {
  readonly publicId: string;
  readonly rawTimestamp: unknown;
  readonly rawSignature: unknown;
  readonly config?: FeedbackSecretConfig | undefined;
  readonly nowMs?: number | undefined;
}): Promise<boolean> {
  const parsed = parseSignedTimestamp(params.rawTimestamp, params.rawSignature);
  if (!parsed) {
    return false;
  }

  const expectedSig = await signFeedbackTimestamp(params.publicId, parsed.tsMs, params.config);
  if (!constantTimeStringEqual(parsed.sig, expectedSig)) {
    return false;
  }

  const nowMs = params.nowMs ?? Date.now();
  const elapsedMs = nowMs - parsed.tsMs;
  return elapsedMs >= FEEDBACK_MIN_FILL_MS && elapsedMs <= FEEDBACK_MAX_FILL_MS;
}
