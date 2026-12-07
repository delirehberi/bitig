import {
  inferProviderFamily,
  levelForSelection,
  listContinueModelOptions,
  pickAvailableModel,
  readEffortOption,
  type AgentRun,
  type AgentRunProviderVisit,
  type HostProviderInstance,
  type ModelLevelCandidate,
  type PickAvailableModelInput,
  type PickAvailableModelResult,
  type RuntimeModel,
  type T3ContinueModelOption,
} from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";
import type { FailoverDeps, PlacedRun } from "./deps";
import { selectionOf } from "./visits";

async function loadCatalog(deps: FailoverDeps, hostId: string): Promise<RuntimeModel[] | undefined> {
  try {
    return await deps.runtime.listModels(hostId);
  } catch (error) {
    // Without the catalog a substitute keeps its mapped options; the failover itself can go on.
    console.warn("loading the host model catalog for run failover failed", error);
    return undefined;
  }
}

function hostProviders(
  modelLevels: readonly ModelLevelCandidate[],
  catalog: readonly RuntimeModel[] | undefined,
): HostProviderInstance[] {
  const providers = new Map<string, HostProviderInstance>();
  const add = (providerInstanceId: string, hint: string | undefined): void => {
    if (providers.has(providerInstanceId)) return;
    const family = inferProviderFamily(providerInstanceId, hint);
    if (family) providers.set(providerInstanceId, { providerInstanceId, family });
  };
  for (const model of catalog ?? []) add(model.providerInstanceId, model.driverKind);
  for (const entry of modelLevels) add(entry.providerInstanceId, entry.model);
  return [...providers.values()];
}

/** What `pickAvailableModel` needs for a run, short of `preferred` and `exclude`. */
export type PickInput = Omit<PickAvailableModelInput, "preferred" | "exclude">;

/**
 * Loads the run's level, the host's chain and its active health rows, or `undefined` when the
 * run's level is unknown (so no equivalent model can be picked).
 */
export async function loadPickInput(
  deps: FailoverDeps,
  run: PlacedRun,
  projectId: string,
  now: number,
): Promise<PickInput | undefined> {
  const failover = deps.store.providerFailover;
  const [modelLevels, unavailable, levels, settings, catalog] = await Promise.all([
    failover.listModelLevels(run.hostId),
    failover.listActiveProviderHealth(run.hostId, now),
    deps.store.listRunLevels({ hostId: run.hostId, now }),
    deps.store.getProjectRunSettings(projectId),
    loadCatalog(deps, run.hostId),
  ]);
  const levelKey = run.levelKey ?? levelForSelection(run, modelLevels, settings?.defaultRunLevel);
  if (!levelKey) return undefined;
  const providerOrder = await failover.getHostProviderOrder(run.hostId, hostProviders(modelLevels, catalog));
  return {
    levels,
    levelKey,
    providerOrder,
    modelLevels,
    unavailable,
    catalog,
    effort: readEffortOption(run.modelOptions),
  };
}

/**
 * The next model for a run that just left `current`. A provider the run has not been on comes
 * first, so the run never switches back while another provider can take it. Otherwise a provider it
 * has been on whose limit or cooldown window has ended gets a new attempt: the health ledger allows
 * one attempt per provider per window. When nothing is available, `until` is the nearest moment a
 * provider at the run's level or one up (including `current`) is available again.
 */
export function pickNextProvider(
  input: PickInput,
  current: AgentRunProviderVisit,
  history: readonly AgentRunProviderVisit[],
): PickAvailableModelResult {
  const unvisited = pickAvailableModel({ ...input, exclude: history.map((visit) => visit.providerInstanceId) });
  if (unvisited.available) return unvisited;
  return pickAvailableModel({ ...input, preferred: selectionOf(current) });
}

/**
 * Lists every confirmed model on the run's host at the run's level or above, annotated with live
 * provider health so the web UI can render the "Continue on …" picker (#BIT-301).
 */
export async function listRunContinueOptions(
  store: Pick<T3D1Store, "listRunLevels" | "getProjectRunSettings" | "providerFailover">,
  run: Pick<AgentRun, "hostId" | "providerInstanceId" | "model" | "levelKey">,
  projectId: string,
  now: number,
): Promise<T3ContinueModelOption[]> {
  if (!run.hostId) return [];
  const failover = store.providerFailover;
  const [modelLevels, health, levels, settings] = await Promise.all([
    failover.listModelLevels(run.hostId),
    failover.listActiveProviderHealth(run.hostId, now),
    store.listRunLevels({ hostId: run.hostId, now }),
    store.getProjectRunSettings(projectId),
  ]);
  const levelKey =
    run.levelKey ??
    (run.providerInstanceId && run.model
      ? levelForSelection(
          { providerInstanceId: run.providerInstanceId, model: run.model },
          modelLevels,
          settings?.defaultRunLevel,
        )
      : settings?.defaultRunLevel);
  const providerOrder = await failover.getHostProviderOrder(run.hostId, hostProviders(modelLevels, undefined));
  return listContinueModelOptions({ levels, levelKey, providerOrder, modelLevels, health });
}
