import { HttpRunProfileRouter, type RunProfileRouter, type RunProfileSuggestionFailure } from "../router";
import type { T3D1Store } from "@bitig/storage-d1";
import { decryptT3Token } from "../crypto";
import type { T3ServiceDeps } from "./deps";

export type RunProfileRouterCreation =
  | { readonly ok: true; readonly router: RunProfileRouter }
  | { readonly ok: false; readonly failure: RunProfileSuggestionFailure };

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
    return { ok: false, failure: { reason: "decrypt_failed" } };
  }
  let record: Awaited<ReturnType<T3D1Store["getAiRouterSettingsRecord"]>>;
  try {
    record = await deps.store.getAiRouterSettingsRecord();
  } catch {
    return { ok: false, failure: { reason: "store_unavailable" } };
  }
  if (!record?.enabled) {
    return { ok: false, failure: { reason: "router_disabled" } };
  }
  if (!record.encryptedApiToken || !record.tokenIv) {
    return { ok: false, failure: { reason: "no_token" } };
  }
  if (!record.baseUrl.trim() || !record.model.trim()) {
    return { ok: false, failure: { reason: "not_configured" } };
  }

  let apiToken: string;
  try {
    apiToken = await decryptT3Token(
      {
        ciphertext: record.encryptedApiToken,
        iv: record.tokenIv,
      },
      deps.encryptionKey,
    );
  } catch {
    return { ok: false, failure: { reason: "decrypt_failed" } };
  }
  if (!apiToken.trim()) {
    return { ok: false, failure: { reason: "no_token" } };
  }

  return {
    ok: true,
    router: new HttpRunProfileRouter({
      baseUrl: record.baseUrl,
      model: record.model,
      apiToken,
      apiStyle: record.apiStyle,
      enabled: record.enabled,
      fetchFn: deps.fetchFn,
    }),
  };
}
