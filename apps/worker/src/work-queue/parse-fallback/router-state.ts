import type { AiRouterApiStyle } from "@bitig/core";
import { decryptT3Token, type EncryptedToken } from "../../t3/crypto";

const ROUTER_REASON_NOT_CONFIGURED = "router disabled or not configured";
const ROUTER_REASON_TOKEN_UNREADABLE = "stored token could not be read";

/** Structural subset of the stored AI router settings row. */
export interface WorkQueueRouterSettingsRecord {
  readonly enabled: boolean;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiStyle: AiRouterApiStyle;
  readonly encryptedApiToken: string | null;
  readonly tokenIv: string | null;
}

export interface WorkQueueRouterConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiToken: string;
  readonly apiStyle: AiRouterApiStyle;
}

export type WorkQueueRouterState =
  | { readonly status: "ready"; readonly config: WorkQueueRouterConfig }
  | { readonly status: "unavailable"; readonly reason: string };

/** The stored settings when the router is enabled and every field it needs is filled in. */
function completeSettings(record: WorkQueueRouterSettingsRecord | undefined) {
  if (!record?.enabled) return undefined;
  const baseUrl = record.baseUrl.trim();
  const model = record.model.trim();
  const { encryptedApiToken: ciphertext, tokenIv: iv, apiStyle } = record;
  if (!baseUrl || !model || !ciphertext || !iv) return undefined;
  const encrypted: EncryptedToken = { ciphertext, iv };
  return { baseUrl, model, encrypted, apiStyle };
}

/**
 * Resolves the stored router settings into a usable config, or explains why not.
 * The API token is decrypted here and never included in any returned reason.
 */
export async function resolveWorkQueueRouterState(
  record: WorkQueueRouterSettingsRecord | undefined,
  encryptionKey: string,
): Promise<WorkQueueRouterState> {
  const stored = completeSettings(record);
  if (!stored) {
    return { status: "unavailable", reason: ROUTER_REASON_NOT_CONFIGURED };
  }
  if (!encryptionKey) {
    return { status: "unavailable", reason: ROUTER_REASON_TOKEN_UNREADABLE };
  }

  const { baseUrl, model, encrypted, apiStyle } = stored;
  let apiToken: string;
  try {
    apiToken = (await decryptT3Token(encrypted, encryptionKey)).trim();
  } catch {
    return { status: "unavailable", reason: ROUTER_REASON_TOKEN_UNREADABLE };
  }
  if (!apiToken) {
    return { status: "unavailable", reason: ROUTER_REASON_NOT_CONFIGURED };
  }

  return { status: "ready", config: { baseUrl, model, apiToken, apiStyle } };
}
