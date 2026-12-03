import { z } from "zod";
import type { RuntimeModel } from "./agent-runtime";
import { MODEL_LEVEL_STATUSES, type ModelLevelSource, type ModelLevelStatus } from "./provider-failover";
import type { ProviderFamily } from "./run-failure";
import { RunLevelKeySchema, type RunLevel } from "./run-profile";
import { T3ModelSelectionOptionsSchema, type T3ModelSelectionOption } from "./t3";

/** Upper bound on one scope's mappings; a host catalog is a few dozen models. */
export const MODEL_LEVEL_GRID_MAX_ENTRIES = 500;
/** Upper bound on a host's provider chain. */
export const MODEL_LEVEL_GRID_MAX_PROVIDERS = 50;

const ProviderInstanceIdSchema = z.string().trim().min(1).max(200);

export const ModelLevelStatusSchema = z.enum(MODEL_LEVEL_STATUSES);

/** One mapping as the Settings grid saves it. Its position among entries of the same level is its rank. */
export const ModelLevelGridEntryInputSchema = z.strictObject({
  providerInstanceId: ProviderInstanceIdSchema,
  model: z.string().trim().min(1).max(200),
  options: T3ModelSelectionOptionsSchema.nullable().exactOptional(),
  levelKey: RunLevelKeySchema,
  status: ModelLevelStatusSchema,
});

/**
 * `PUT /api/orgs/:id/model-levels` (BIT-296). Replaces every mapping in one scope: a host, or the
 * org-wide default (`hostId: null`). `providerOrder` is the host's failover chain; it is ignored for the
 * default scope, which has no host.
 */
export const SaveModelLevelGridInputSchema = z
  .strictObject({
    hostId: z.string().trim().min(1).max(200).nullable(),
    entries: z.array(ModelLevelGridEntryInputSchema).max(MODEL_LEVEL_GRID_MAX_ENTRIES),
    providerOrder: z.array(ProviderInstanceIdSchema).max(MODEL_LEVEL_GRID_MAX_PROVIDERS).exactOptional(),
  })
  .refine(
    (input) => new Set(input.entries.map((entry) => modelLevelEntryKey(entry))).size === input.entries.length,
    { message: "Each model can map to one level only", path: ["entries"] },
  )
  .refine((input) => new Set(input.providerOrder ?? []).size === (input.providerOrder ?? []).length, {
    message: "Each provider can appear once in the provider order",
    path: ["providerOrder"],
  });
export type SaveModelLevelGridInput = z.output<typeof SaveModelLevelGridInputSchema>;

/** One mapping shown in the grid. `inherited` marks an org-wide default seen from a host scope. */
export interface ModelLevelGridEntry {
  readonly providerInstanceId: string;
  readonly model: string;
  readonly options: T3ModelSelectionOption[] | null;
  readonly levelKey: string;
  readonly rank: number;
  readonly status: ModelLevelStatus;
  readonly source: ModelLevelSource;
  readonly inherited: boolean;
}

export interface ModelLevelGridProvider {
  readonly providerInstanceId: string;
  /** `undefined` for a provider Bitig does not know; it stays out of the default failover chain. */
  readonly family?: ProviderFamily | undefined;
}

/** `GET /api/orgs/:id/model-levels` (BIT-296): everything the Settings grid shows for one scope. */
export interface ModelLevelGrid {
  readonly hostId: string | null;
  readonly levels: RunLevel[];
  readonly entries: ModelLevelGridEntry[];
  /** The scope's model catalog: the host's, or every host's for the default scope. */
  readonly catalog: RuntimeModel[];
  /** Why the catalog could not be loaded (e.g. the host is offline); saved mappings still show. */
  readonly catalogError?: string | undefined;
  readonly providers: ModelLevelGridProvider[];
  /** The host's failover chain, first to last; empty for the default scope. */
  readonly providerOrder: string[];
  /** Whether the org's AI router is on, so "Suggest levels" can ask it about models no rule knows. */
  readonly routerEnabled: boolean;
}

/** `POST /api/orgs/:id/model-levels/suggest` (BIT-296). */
export interface ModelLevelSuggestResult {
  readonly grid: ModelLevelGrid;
  /** How many new suggestions each source added. */
  readonly added: { readonly rule: number; readonly router: number };
  /** Catalog models still without a level (`provider/model`), e.g. because the router was unsure. */
  readonly unplaced: string[];
  /** Why the router gave no answer, when it was asked and failed. */
  readonly routerFailure?: string | undefined;
}

/** Identity of a mapping within a scope: provider instance and model. */
export function modelLevelEntryKey(entry: { readonly providerInstanceId: string; readonly model: string }): string {
  return `${entry.providerInstanceId}\u0000${entry.model}`;
}
