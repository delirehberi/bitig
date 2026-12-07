import type { ModelLevelGrid, ModelLevelSuggestResult, SaveModelLevelGridInput } from "@bitig/core";
import { isRecord, orgPath, request } from "./run-orchestration";

/** REST client for the model level grid (BIT-296): which catalog models run at each level, per host. */

function isModelLevelGrid(body: unknown): body is ModelLevelGrid {
  return (
    isRecord(body) &&
    Array.isArray(body.levels) &&
    Array.isArray(body.entries) &&
    Array.isArray(body.catalog) &&
    Array.isArray(body.providerOrder) &&
    typeof body.routerEnabled === "boolean"
  );
}

function isSuggestResult(body: unknown): body is ModelLevelSuggestResult {
  return isRecord(body) && isModelLevelGrid(body.grid) && isRecord(body.added) && Array.isArray(body.unplaced);
}

/** `hostId: null` is the org-wide default that applies to every host without its own mapping. */
export function fetchModelLevelGrid(
  orgIdOrSlug: string,
  hostId: string | null,
  signal?: AbortSignal,
): Promise<ModelLevelGrid> {
  const query = hostId ? `?hostId=${encodeURIComponent(hostId)}` : "";
  return request(
    orgPath(orgIdOrSlug, `model-levels${query}`),
    { signal, withActiveOrg: false, fallback: "Could not load model levels" },
    isModelLevelGrid,
  );
}

export function saveModelLevelGrid(orgIdOrSlug: string, input: SaveModelLevelGridInput): Promise<ModelLevelGrid> {
  return request(
    orgPath(orgIdOrSlug, "model-levels"),
    { method: "PUT", body: input, withActiveOrg: false, fallback: "Could not save model levels" },
    isModelLevelGrid,
  );
}

export function suggestModelLevels(orgIdOrSlug: string, hostId: string | null): Promise<ModelLevelSuggestResult> {
  return request(
    orgPath(orgIdOrSlug, "model-levels/suggest"),
    { method: "POST", body: { hostId }, withActiveOrg: false, fallback: "Could not suggest model levels" },
    isSuggestResult,
  );
}
