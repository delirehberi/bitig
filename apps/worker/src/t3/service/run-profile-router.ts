import { HttpRunProfileRouter, type RunProfileRouter, type RunProfileSuggestionFailure } from "../router";
import type { T3D1Store } from "@bitig/storage-d1";
import { decryptT3Token } from "../crypto";
import type { T3ServiceDeps } from "./deps";

export type RunProfileRouterCreation =
  | { readonly ok: true; readonly router: RunProfileRouter }
  | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };

type AiRouterRecord = NonNullable<Awaited<ReturnType<T3D1Store["getAiRouterSettingsRecord"]>>>;

function creationFailed(
  reason: "decrypt_failed" | "store_unavailable" | "router_disabled" | "no_token" | "not_configured",
): RunProfileRouterCreation {
  return { ok: false, failure: { reason } };
}

async function createRouterFromRecord(
  record: AiRouterRecord,
  deps: Pick<T3ServiceDeps, "encryptionKey" | "fetchFn">,
): Promise<RunProfileRouterCreation> {
  const { baseUrl, model, apiStyle, enabled, encryptedApiToken: ciphertext, tokenIv: iv } = record;
  if (!ciphertext || !iv) return creationFailed("no_token");
  if (!baseUrl.trim() || !model.trim()) return creationFailed("not_configured");

  let apiToken: string;
  try {
    apiToken = await decryptT3Token({ ciphertext, iv }, deps.encryptionKey);
  } catch {
    return creationFailed("decrypt_failed");
  }
  if (!apiToken.trim()) return creationFailed("no_token");

  const { fetchFn } = deps;
  return { ok: true, router: new HttpRunProfileRouter({ baseUrl, model, apiToken, apiStyle, enabled, fetchFn }) };
}

/**
 * Builds the organisation's AI router, or reports why there is none (#BIT-208).
 * The API token is decrypted here and never included in the failure.
 */
export async function createOrgRunProfileRouter(
  deps: Pick<T3ServiceDeps, "store" | "encryptionKey" | "fetchFn" | "runProfileRouter">,
): Promise<RunProfileRouterCreation> {
  if (deps.runProfileRouter) {
    return { ok: true, router: deps.runProfileRouter };
  }
  if (!deps.encryptionKey) {
    return creationFailed("decrypt_failed");
  }
  let record: AiRouterRecord | undefined;
  try {
    record = await deps.store.getAiRouterSettingsRecord();
  } catch {
    return creationFailed("store_unavailable");
  }
  return record?.enabled ? createRouterFromRecord(record, deps) : creationFailed("router_disabled");
}
