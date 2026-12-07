/**
 * Umbrella task child resolution, progress summaries, and API contracts (#BIT-191).
 *
 * Environment-neutral: no Node, DOM or Workers APIs.
 */
export { hasExplicitUmbrellaMarker, isHiddenUnderUmbrella } from "./umbrella/visibility";
export { formatUmbrellaProgress, type UmbrellaProgressSummary } from "./umbrella/progress";
export { buildUmbrellaIndex, type UmbrellaIndex } from "./umbrella/index-builder";
export type { LegacyHierarchyProvenance } from "./umbrella/legacy-links";
export {
  buildLegacyHierarchyInventory,
  ImportHierarchyInputSchema,
  type ImportedHierarchyEdge,
  type ImportHierarchyInput,
  type ImportHierarchyResponse,
  type LegacyHierarchyCandidate,
  type LegacyHierarchyConflictReason,
  type LegacyHierarchyInventoryResponse,
  type RejectedHierarchyEdge,
} from "./umbrella/inventory";
export {
  StartUmbrellaReadyChildrenInputSchema,
  type StartUmbrellaReadyChildrenInput,
  type StopUmbrellaChildrenResponse,
  type UmbrellaChildItem,
  type UmbrellaChildrenStatusResponse,
  type UmbrellaLaunchReadiness,
  type UmbrellaReadyBatchItem,
} from "./umbrella/children";
