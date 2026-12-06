import type { SaveRunLevelsInput } from "@bitig/storage-d1";
import type {
  RunLevel,
  RunLevelModelBinding,
  T3ModelCapability,
  T3ModelSelection,
  T3ModelSelectionOption,
} from "@bitig/core";
import { listT3ModelCapabilities } from "./capabilities";
import { currentTime, makeValidationIssue, type T3ServiceDeps } from "./deps";

export interface ValidateAndSaveOrgRunLevelsInput {
  readonly levels: SaveRunLevelsInput["levels"];
  readonly models?: SaveRunLevelsInput["models"] | undefined;
  readonly replacementKeys?: Readonly<Record<string, string>> | undefined;
  readonly defaultReplacementKey?: string | undefined;
}

type CapabilityDeps = Pick<T3ServiceDeps, "store" | "encryptionKey" | "fetchFn">;

interface LevelBinding {
  readonly levelKey: string;
  readonly selection: T3ModelSelection;
}

/** Groups the model of every level by host ID; models for any host are under the empty key. */
function groupBindingsByHost({ levels, models = [] }: ValidateAndSaveOrgRunLevelsInput): Map<string, LevelBinding[]> {
  const bindings = [
    ...levels.map(({ key, selection }) => ({ hostId: "", levelKey: key, selection })),
    ...models.map(({ hostId, levelKey, selection }) => ({ hostId: (hostId ?? "").trim(), levelKey, selection })),
  ];
  const byHost = new Map<string, LevelBinding[]>();
  for (const { hostId, levelKey, selection } of bindings) {
    if (selection) byHost.set(hostId, [...(byHost.get(hostId) ?? []), { levelKey, selection }]);
  }
  return byHost;
}

/** The models of one host, or of every connected host for the empty key. */
async function loadCapabilities(
  { store, encryptionKey, fetchFn }: CapabilityDeps,
  hostKey: string,
  cache: Cache | undefined,
): Promise<T3ModelCapability[]> {
  const listForHost = (hostId: string | undefined) =>
    listT3ModelCapabilities({ store, encryptionKey, fetchFn, hostId }, cache);
  if (hostKey) return listForHost(hostKey);
  const connections = await store.listConnections();
  if (connections.length === 0) return listForHost(undefined);
  return (await Promise.all(connections.map((connection) => listForHost(connection.id)))).flat();
}

function assertOptionSupported(
  capability: T3ModelCapability,
  option: T3ModelSelectionOption,
  levelKey: string,
): void {
  const descriptor = capability.options?.find((candidate) => candidate.id === option.id);
  if (!descriptor) {
    makeValidationIssue(
      "models",
      `Option "${option.id}" is not supported by model "${capability.model}" for level "${levelKey}".`,
    );
  }
  if (descriptor.values.length > 0 && !descriptor.values.includes(option.value)) {
    makeValidationIssue(
      "models",
      `Option value "${option.id}=${String(option.value)}" is not supported by model "${capability.model}" for level "${levelKey}".`,
    );
  }
}

function assertBindingSupported({ levelKey, selection }: LevelBinding, capabilities: readonly T3ModelCapability[]): void {
  const providerInstanceId = selection.providerInstanceId.trim();
  const model = selection.model.trim();
  const capability = capabilities.find(
    (candidate) => candidate.providerInstanceId === providerInstanceId && candidate.model === model,
  );
  if (!capability) {
    makeValidationIssue(
      "models",
      `Model "${model}" on provider "${providerInstanceId}" is not available in orchestrator_capabilities for level "${levelKey}".`,
    );
  }
  for (const option of selection.options ?? []) {
    assertOptionSupported(capability, option, levelKey);
  }
}

export async function validateAndSaveOrgRunLevels(
  deps: Pick<T3ServiceDeps, "store" | "encryptionKey" | "fetchFn" | "now">,
  input: ValidateAndSaveOrgRunLevelsInput,
  cache?: Cache,
): Promise<{
  readonly levels: RunLevel[];
  readonly models: RunLevelModelBinding[];
}> {
  for (const [hostKey, bindings] of groupBindingsByHost(input)) {
    const capabilities = await loadCapabilities(deps, hostKey, cache);
    for (const binding of bindings) {
      assertBindingSupported(binding, capabilities);
    }
  }

  const now = currentTime(deps);
  await deps.store.saveRunLevels({
    levels: input.levels,
    models: input.models,
    replacementKeys: input.replacementKeys,
    defaultReplacementKey: input.defaultReplacementKey,
    now,
  });

  const [levels, models] = await Promise.all([
    deps.store.listRunLevels({ now }),
    deps.store.listRunLevelModels(),
  ]);
  return { levels, models };
}
