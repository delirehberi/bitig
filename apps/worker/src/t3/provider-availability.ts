import {
  classifyRunStop,
  type HostProviderInstance,
  inferProviderFamily,
  levelForSelection,
  type ModelLevelCandidate,
  pickAvailableModel,
  readEffortOption,
  type ResolvedRunSelection,
  type RuntimeModel,
  type T3ModelSelection,
  ValidationError,
} from "@bitig/core";
import type { D1ProviderFailoverStore, T3D1Store } from "@bitig/storage-d1";
import { UNKNOWN_RESET_MS } from "../failover/continue";
import { omitFalsy, omitUndefined } from "./records";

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

type HostAvailabilityInput = ProviderAvailabilityInput & { readonly hostId: string };

/** Picks a confirmed model at the level, or one level up, on the host's available providers. */
async function pickHostModel(
  store: ProviderAvailabilityStore,
  hostId: string,
  request: Omit<Parameters<typeof pickAvailableModel>[0], "providerOrder">,
): Promise<ReturnType<typeof pickAvailableModel>> {
  const providers = hostProviders(request.modelLevels, request.catalog);
  const providerOrder = await ignoreMissingT3Table(
    store.providerFailover.getHostProviderOrder(hostId, providers),
    [],
  );
  return pickAvailableModel({ ...request, providerOrder });
}

/** Picks a model for a level that is mapped only in `model_levels`. */
async function resolveUnmappedLevel(
  store: ProviderAvailabilityStore,
  { hostId, resolved, now, loadCatalog }: HostAvailabilityInput,
): Promise<ResolvedRunSelection> {
  const unmapped = resolved.skipped.find((rule) => rule.reason === "unmapped_level");
  if (!unmapped) return resolved;
  const failover = store.providerFailover;
  const modelLevels = await ignoreMissingT3Table(failover.listModelLevels(hostId), []);
  if (!modelLevels.some((entry) => entry.status === "confirmed")) return resolved;
  const [unavailable, levels, catalog] = await Promise.all([
    ignoreMissingT3Table(failover.listActiveProviderHealth(hostId, now), []),
    store.listRunLevels({ hostId, now }),
    loadCatalogOrSkip(loadCatalog),
  ]);
  const { levelKey } = unmapped;
  const picked = await pickHostModel(store, hostId, { levels, levelKey, modelLevels, unavailable, catalog });
  if (picked.available) {
    const skipped = resolved.skipped.filter((rule) => rule !== unmapped);
    return {
      selection: picked.selection,
      source: unmapped.rule,
      levelKey: picked.levelKey,
      skipped,
      ...omitFalsy({ profileSource: resolved.profileSource }),
      ...omitUndefined({ skippedReason: skipped[0]?.message }),
    };
  }
  if (!picked.until) return resolved;
  throw new ProvidersUnavailableError(
    `No provider has a confirmed model available at level "${levelKey}" or one level up until ${picked.until}.`,
    levelKey,
    picked.until,
  );
}

/** Keeps the selected model, or swaps in an equivalent one while its provider is limited or degraded. */
async function replaceUnavailableModel(
  store: ProviderAvailabilityStore,
  input: HostAvailabilityInput,
  selection: T3ModelSelection,
): Promise<ResolvedRunSelection> {
  const { hostId, projectId, resolved, now } = input;
  const failover = store.providerFailover;
  const unavailable = await ignoreMissingT3Table(failover.listActiveProviderHealth(hostId, now), []);
  const blocking = unavailable.find((entry) => entry.providerInstanceId === selection.providerInstanceId);
  if (!blocking) return resolved;

  const [modelLevels, levels, projectSettings, catalog] = await Promise.all([
    ignoreMissingT3Table(failover.listModelLevels(hostId), []),
    store.listRunLevels({ hostId, now }),
    store.getProjectRunSettings(projectId),
    loadCatalogOrSkip(input.loadCatalog),
  ]);
  const levelKey = resolved.levelKey ?? levelForSelection(selection, modelLevels, projectSettings?.defaultRunLevel);
  const blockedBy = `${selection.providerInstanceId} is ${blocking.status} until ${blocking.until}`;
  if (!levelKey) {
    throw new ProvidersUnavailableError(
      `${blockedBy}, and model ${selection.model} has no run level to pick an equivalent from.`,
      undefined,
      blocking.until,
    );
  }

  const effort = readEffortOption(selection.options);
  const request = { levels, levelKey, modelLevels, unavailable, preferred: selection, effort, catalog };
  const picked = await pickHostModel(store, hostId, request);
  if (!picked.available) {
    const until = picked.until ? ` until ${picked.until}` : "";
    throw new ProvidersUnavailableError(
      `No provider has a confirmed model available at level "${levelKey}" or one level up${until} (${blockedBy}).`,
      levelKey,
      picked.until,
    );
  }
  const note = `${blockedBy}; using ${picked.selection.model} (${picked.selection.providerInstanceId}) at level "${picked.levelKey}"`;
  const skippedReason = [resolved.skippedReason, note].filter(Boolean).join("; ");
  return { ...resolved, selection: picked.selection, levelKey: picked.levelKey, skippedReason };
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
  const { hostId, resolved } = input;
  if (!hostId) return resolved;
  return resolved.selection
    ? replaceUnavailableModel(store, { ...input, hostId }, resolved.selection)
    : resolveUnmappedLevel(store, { ...input, hostId });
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
