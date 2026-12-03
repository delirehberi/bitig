import {
  ValidationError,
  classifyRunStop,
  inferProviderFamily,
  levelForSelection,
  pickAvailableModel,
  readEffortOption,
  type HostProviderInstance,
  type ModelLevelCandidate,
  type ResolvedRunSelection,
  type RuntimeModel,
} from "@bitig/core";
import type { D1ProviderFailoverStore, T3D1Store } from "@bitig/storage-d1";
import { UNKNOWN_RESET_MS } from "../failover/continue";

/** The parts of the T3 store the pre-launch check reads. */
export type ProviderAvailabilityStore = Pick<T3D1Store, "listRunLevels" | "getProjectRunSettings"> & {
  readonly providerFailover: Pick<
    D1ProviderFailoverStore,
    "listActiveProviderHealth" | "listModelLevels" | "getHostProviderOrder"
  >;
};

/**
 * Resolves `fallback` when a table or column the query needs does not exist yet, e.g. while a
 * deployed Worker runs ahead of its D1 migration.
 */
export async function ignoreMissingT3Table<T>(promise: Promise<T>, fallback: T): Promise<T> {
  try {
    return await promise;
  } catch (err) {
    const message =
      err instanceof Error
        ? `${err.message} ${err.cause instanceof Error ? err.cause.message : ""}`
        : String(err);
    if (message.includes("no such table") || message.includes("no such column")) {
      return fallback;
    }
    throw err;
  }
}

/** No provider can take the launch now: every candidate at its level (and one up) is limited or degraded. */
export class ProvidersUnavailableError extends ValidationError {
  /** The sentence shown to people, without the validation prefix. */
  readonly detail: string;
  readonly levelKey: string | undefined;
  /** ISO 8601 time the first skipped provider becomes available again, when known. */
  readonly until: string | undefined;

  constructor(detail: string, levelKey: string | undefined, until: string | undefined) {
    super("t3", [{ code: "custom", path: ["selection"], message: detail, input: levelKey }]);
    this.name = "ProvidersUnavailableError";
    this.detail = detail;
    this.levelKey = levelKey;
    this.until = until;
  }
}

export interface ProviderAvailabilityInput {
  hostId: string | undefined;
  projectId: string;
  resolved: ResolvedRunSelection;
  /** Epoch milliseconds. */
  now: number;
  /** Loads the host's model catalog. Only called when a substitute model has to be picked. */
  loadCatalog?: (() => Promise<readonly RuntimeModel[]>) | undefined;
}

function hostProviders(
  modelLevels: readonly ModelLevelCandidate[],
  catalog: readonly RuntimeModel[] | undefined,
): HostProviderInstance[] {
  const providers = new Map<string, HostProviderInstance>();
  const add = (providerInstanceId: string, hint?: string): void => {
    if (providers.has(providerInstanceId)) return;
    const family = inferProviderFamily(providerInstanceId, hint);
    if (family) providers.set(providerInstanceId, { providerInstanceId, family });
  };
  for (const model of catalog ?? []) add(model.providerInstanceId, model.driverKind);
  for (const entry of modelLevels) add(entry.providerInstanceId, entry.model);
  return [...providers.values()];
}

async function loadCatalogOrSkip(
  load: ProviderAvailabilityInput["loadCatalog"],
): Promise<readonly RuntimeModel[] | undefined> {
  if (!load) return undefined;
  try {
    return await load();
  } catch (error) {
    // Without the catalog a substitute keeps its mapped options; the launch itself can still go on.
    console.warn("loading the host model catalog for provider failover failed", error);
    return undefined;
  }
}

/**
 * Pre-launch provider check (#BIT-295). Keeps `resolved` when its provider has no active
 * `provider_health` row on the host; otherwise swaps in the first available confirmed model at the
 * same level (or one level up) from `pickAvailableModel`. Also resolves a level mapped only in
 * `model_levels` (without a `run_level_models` row). Throws `ProvidersUnavailableError` when no
 * provider can take the launch, so a task never starts on a provider that is at its limit.
 */
export async function applyProviderAvailability(
  store: ProviderAvailabilityStore,
  input: ProviderAvailabilityInput,
): Promise<ResolvedRunSelection> {
  if (!input.hostId) return input.resolved;
  const failover = store.providerFailover;
  const selection = input.resolved.selection;
  if (!selection) {
    const unmapped = input.resolved.skipped.find((rule) => rule.reason === "unmapped_level");
    if (!unmapped) return input.resolved;
    const modelLevels = await ignoreMissingT3Table(failover.listModelLevels(input.hostId), []);
    if (!modelLevels.some((entry) => entry.status === "confirmed")) return input.resolved;
    const [health, levels, catalog] = await Promise.all([
      ignoreMissingT3Table(failover.listActiveProviderHealth(input.hostId, input.now), []),
      store.listRunLevels({ hostId: input.hostId, now: input.now }),
      loadCatalogOrSkip(input.loadCatalog),
    ]);
    const providerOrder = await ignoreMissingT3Table(
      failover.getHostProviderOrder(input.hostId, hostProviders(modelLevels, catalog)),
      [],
    );
    const picked = pickAvailableModel({
      levels,
      levelKey: unmapped.levelKey,
      providerOrder,
      modelLevels,
      unavailable: health,
      catalog,
    });
    if (picked.available) {
      const remainingSkipped = input.resolved.skipped.filter((rule) => rule !== unmapped);
      const firstRemaining = remainingSkipped[0];
      return {
        selection: picked.selection,
        source: unmapped.rule,
        levelKey: picked.levelKey,
        ...(input.resolved.profileSource ? { profileSource: input.resolved.profileSource } : {}),
        skipped: remainingSkipped,
        ...(firstRemaining ? { skippedReason: firstRemaining.message } : {}),
      };
    }
    if (picked.until) {
      throw new ProvidersUnavailableError(
        `No provider has a confirmed model available at level "${unmapped.levelKey}" or one level up until ${picked.until}.`,
        unmapped.levelKey,
        picked.until,
      );
    }
    return input.resolved;
  }

  const health = await ignoreMissingT3Table(failover.listActiveProviderHealth(input.hostId, input.now), []);
  const blocking = health.find((entry) => entry.providerInstanceId === selection.providerInstanceId);
  if (!blocking) return input.resolved;

  const [modelLevels, levels, projectSettings, catalog] = await Promise.all([
    ignoreMissingT3Table(failover.listModelLevels(input.hostId), []),
    store.listRunLevels({ hostId: input.hostId, now: input.now }),
    store.getProjectRunSettings(input.projectId),
    loadCatalogOrSkip(input.loadCatalog),
  ]);
  const levelKey =
    input.resolved.levelKey ?? levelForSelection(selection, modelLevels, projectSettings?.defaultRunLevel);
  const blockedBy = `${selection.providerInstanceId} is ${blocking.status} until ${blocking.until}`;
  if (!levelKey) {
    throw new ProvidersUnavailableError(
      `${blockedBy}, and model ${selection.model} has no run level to pick an equivalent from.`,
      undefined,
      blocking.until,
    );
  }

  const providerOrder = await ignoreMissingT3Table(
    failover.getHostProviderOrder(input.hostId, hostProviders(modelLevels, catalog)),
    [],
  );
  const picked = pickAvailableModel({
    levels,
    levelKey,
    providerOrder,
    modelLevels,
    unavailable: health,
    preferred: selection,
    effort: readEffortOption(selection.options),
    catalog,
  });
  if (!picked.available) {
    throw new ProvidersUnavailableError(
      `No provider has a confirmed model available at level "${levelKey}" or one level up` +
        (picked.until ? ` until ${picked.until}` : "") +
        ` (${blockedBy}).`,
      levelKey,
      picked.until,
    );
  }
  const note = `${blockedBy}; using ${picked.selection.model} (${picked.selection.providerInstanceId}) at level "${picked.levelKey}"`;
  return {
    ...input.resolved,
    selection: picked.selection,
    levelKey: picked.levelKey,
    skippedReason: input.resolved.skippedReason ? `${input.resolved.skippedReason}; ${note}` : note,
  };
}

/**
 * Records a provider as `limited` in `provider_health` when a launch call fails immediately with a
 * usage-limit error (#BIT-300). Returns `true` when a ledger row was recorded, so the work queue
 * can immediately try the next available provider at the same level or wait until the nearest reset.
 */
export async function recordLaunchProviderLimitIfNeeded(
  store: { readonly providerFailover: Pick<D1ProviderFailoverStore, "recordProviderHealth"> },
  input: {
    hostId: string | undefined;
    providerInstanceId: string | undefined;
    model?: string | undefined;
    error: unknown;
    now: number;
  },
): Promise<boolean> {
  if (!input.hostId || !input.providerInstanceId) return false;
  const family = inferProviderFamily(input.providerInstanceId, input.model);
  if (!family) return false;
  const message = input.error instanceof Error ? input.error.message : String(input.error);
  const classified = classifyRunStop(message, family, new Date(input.now));
  if (classified.class !== "usage_limit") return false;
  const until = classified.resetAt ? Date.parse(classified.resetAt) : input.now + UNKNOWN_RESET_MS;
  return ignoreMissingT3Table(
    store.providerFailover
      .recordProviderHealth({
        hostId: input.hostId,
        providerInstanceId: input.providerInstanceId,
        status: "limited",
        untilSource: classified.resetAt ? "parsed" : "default",
        reason: classified.message,
        until: Number.isFinite(until) ? until : input.now + UNKNOWN_RESET_MS,
        now: input.now,
      })
      .then(() => true),
    false,
  );
}
