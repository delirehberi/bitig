import {
  type T3ModelOption,
  T3ModelOptionSchema,
  type T3ModelSelection,
  T3ModelSelectionOptionsSchema,
} from "@bitig/core";

/** Keeps the model options T3 lists (`[{ id, values, default? }]`), dropping malformed entries. */
export function parseModelOptions(raw: unknown): T3ModelOption[] {
  if (!Array.isArray(raw)) return [];
  const options: T3ModelOption[] = [];
  for (const item of raw) {
    const parsed = T3ModelOptionSchema.safeParse(item);
    if (parsed.success) {
      options.push(parsed.data);
    }
  }
  return options;
}

/**
 * Reads `modelSelection` from a `t3_thread_configure` result. T3 names the provider instance
 * `instanceId`; options come as `[{ id, value }]`.
 */
export function parseThreadModelSelection(payload: Record<string, unknown>): T3ModelSelection | undefined {
  const raw = payload.modelSelection;
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  const model = typeof rec.model === "string" ? rec.model.trim() : "";
  const instanceId =
    typeof rec.instanceId === "string"
      ? rec.instanceId.trim()
      : typeof rec.provider === "string"
        ? rec.provider.trim()
        : "";
  if (!model || !instanceId) return undefined;
  const options = T3ModelSelectionOptionsSchema.safeParse(rec.options);
  return {
    providerInstanceId: instanceId,
    model,
    ...(options.success && options.data.length > 0 ? { options: options.data } : {}),
  };
}
