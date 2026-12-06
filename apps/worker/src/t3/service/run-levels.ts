import type { SaveRunLevelsInput } from "@bitig/storage-d1";
import type { RunLevel, RunLevelModelBinding, T3ModelCapability, T3ModelSelection } from "@bitig/core";
import { listT3ModelCapabilities } from "./capabilities";
import { makeValidationIssue, type T3ServiceDeps } from "./deps";

export interface ValidateAndSaveOrgRunLevelsInput {
  readonly levels: SaveRunLevelsInput["levels"];
  readonly models?: SaveRunLevelsInput["models"] | undefined;
  readonly replacementKeys?: Readonly<Record<string, string>> | undefined;
  readonly defaultReplacementKey?: string | undefined;
}

export async function validateAndSaveOrgRunLevels(
  deps: Pick<T3ServiceDeps, "store" | "encryptionKey" | "fetchFn" | "now">,
  input: ValidateAndSaveOrgRunLevelsInput,
  cache?: Cache,
): Promise<{
  readonly levels: RunLevel[];
  readonly models: RunLevelModelBinding[];
}> {
  const bindingsByHost = new Map<string, { levelKey: string; selection: T3ModelSelection }[]>();
  const addBinding = (levelKey: string, hostId: string | null | undefined, selection: T3ModelSelection) => {
    const hostKey = (hostId ?? "").trim();
    const bucket = bindingsByHost.get(hostKey) ?? [];
    bucket.push({ levelKey, selection });
    bindingsByHost.set(hostKey, bucket);
  };

  for (const level of input.levels) {
    if (level.selection) {
      addBinding(level.key, null, level.selection);
    }
  }
  for (const entry of input.models ?? []) {
    addBinding(entry.levelKey, entry.hostId, entry.selection);
  }

  for (const [hostKey, bindings] of bindingsByHost.entries()) {
    let capabilities: T3ModelCapability[];
    if (hostKey) {
      capabilities = await listT3ModelCapabilities(
        {
          store: deps.store,
          encryptionKey: deps.encryptionKey,
          fetchFn: deps.fetchFn,
          hostId: hostKey,
        },
        cache,
      );
    } else {
      const connections = await deps.store.listConnections();
      if (connections.length === 0) {
        capabilities = await listT3ModelCapabilities(
          {
            store: deps.store,
            encryptionKey: deps.encryptionKey,
            fetchFn: deps.fetchFn,
          },
          cache,
        );
      } else {
        const allCaps = await Promise.all(
          connections.map((conn) =>
            listT3ModelCapabilities(
              {
                store: deps.store,
                encryptionKey: deps.encryptionKey,
                fetchFn: deps.fetchFn,
                hostId: conn.id,
              },
              cache,
            ),
          ),
        );
        capabilities = allCaps.flat();
      }
    }

    for (const binding of bindings) {
      const providerInstanceId = binding.selection.providerInstanceId.trim();
      const model = binding.selection.model.trim();
      const cap = capabilities.find(
        (c) => c.providerInstanceId === providerInstanceId && c.model === model,
      );
      if (!cap) {
        makeValidationIssue(
          "models",
          `Model "${model}" on provider "${providerInstanceId}" is not available in orchestrator_capabilities for level "${binding.levelKey}".`,
        );
      }

      if (binding.selection.options && binding.selection.options.length > 0) {
        for (const opt of binding.selection.options) {
          const optDescriptor = cap.options?.find((d) => d.id === opt.id);
          if (!optDescriptor) {
            makeValidationIssue(
              "models",
              `Option "${opt.id}" is not supported by model "${model}" for level "${binding.levelKey}".`,
            );
          }
          if (
            optDescriptor.values.length > 0 &&
            !optDescriptor.values.includes(opt.value)
          ) {
            makeValidationIssue(
              "models",
              `Option value "${opt.id}=${String(opt.value)}" is not supported by model "${model}" for level "${binding.levelKey}".`,
            );
          }
        }
      }
    }
  }

  const now = deps.now ? deps.now() : Date.now();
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
