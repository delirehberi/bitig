import {
  type T3ModelCapability,
  T3ModelCapabilitySchema,
  T3ModelOptionSchema,
  type T3ModelSelection,
  type T3ModelSelectionOption,
  T3ModelSelectionOptionsSchema,
} from "@bitig/core";
import type { T3CallTool } from "./session";
import { firstStringField, firstTextField, isRecord, omitUndefined, parseItems } from "../records";

/**
 * Reads `modelSelection` from a `t3_thread_configure` result. T3 names the provider instance
 * `instanceId`; options come as `[{ id, value }]`.
 */
export function parseThreadModelSelection(payload: Record<string, unknown>): T3ModelSelection | undefined {
  const raw = payload.modelSelection;
  if (!isRecord(raw)) return undefined;
  const model = firstStringField(raw, "model");
  const providerInstanceId = firstStringField(raw, "instanceId", "provider");
  if (!model || !providerInstanceId) return undefined;
  const options = T3ModelSelectionOptionsSchema.safeParse(raw.options).data ?? [];
  return { providerInstanceId, model, ...(options.length > 0 ? { options } : {}) };
}

/** A model selection as `t3_thread_launch` and `t3_thread_configure` take it. */
export function toT3ModelSelectionArgs(selection: {
  readonly model: string;
  readonly providerInstanceId?: string | undefined;
  readonly options?: readonly T3ModelSelectionOption[] | undefined;
}): Record<string, unknown> {
  const { model, providerInstanceId, options = [] } = selection;
  return {
    model,
    ...(providerInstanceId ? { instanceId: providerInstanceId } : {}),
    ...(options.length > 0 ? { options: options.map((opt) => ({ id: opt.id, value: opt.value })) } : {}),
  };
}

/** One entry of a provider's `models`: a model name, or a record with its label and options. */
function parseModelEntry(entry: unknown): Record<string, unknown> | undefined {
  if (typeof entry === "string") return { model: entry.trim() };
  if (!isRecord(entry)) return undefined;
  // Keeps the options T3 lists (`[{ id, values, default? }]`), dropping malformed ones.
  const options = parseItems(entry.options, (option) => T3ModelOptionSchema.safeParse(option).data);
  const label = firstStringField(entry, "label", "name");
  return {
    model: firstStringField(entry, "model", "id", "slug"),
    ...(label ? { label } : {}),
    ...(options.length > 0 ? { options } : {}),
  };
}

function parseProviderCapabilities(target: unknown): T3ModelCapability[] | undefined {
  if (!isRecord(target) || target.canRunChildTask === false) return undefined;
  const provider = omitUndefined({
    providerInstanceId: firstTextField(target, "providerInstanceId"),
    driverKind: firstTextField(target, "driverKind"),
    displayName: firstTextField(target, "displayName"),
  });
  return parseItems(target.models, (entry) => {
    const model = parseModelEntry(entry);
    return model && T3ModelCapabilitySchema.safeParse({ ...provider, ...model }).data;
  });
}

export async function listModelCapabilities(callTool: T3CallTool): Promise<T3ModelCapability[]> {
  const payload = await callTool("orchestrator_capabilities", {});
  const targets = Array.isArray(payload.providers) ? payload.providers : payload.targets;
  return parseItems(targets, parseProviderCapabilities).flat();
}
