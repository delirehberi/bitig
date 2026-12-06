import { z } from "zod";

const T3_MODEL_OPTION_ID_MAX = 100;
const T3_MODEL_OPTION_VALUE_MAX = 100;
const T3_MODEL_OPTION_VALUES_MAX = 50;
const T3_MODEL_OPTIONS_MAX = 20;

/** One model option value from `orchestrator_capabilities` (e.g. an effort level, or a fast-mode flag). */
export const T3ModelOptionValueSchema = z.union([z.string().trim().min(1).max(T3_MODEL_OPTION_VALUE_MAX), z.boolean()]);
export type T3ModelOptionValue = z.output<typeof T3ModelOptionValueSchema>;

/** A model option a T3 provider offers, e.g. `{ id: "effort", values: ["low", "high"], default: "low" }`. */
export const T3ModelOptionSchema = z.strictObject({
  id: z.string().trim().min(1).max(T3_MODEL_OPTION_ID_MAX),
  values: z.array(T3ModelOptionValueSchema).max(T3_MODEL_OPTION_VALUES_MAX),
  default: T3ModelOptionValueSchema.exactOptional(),
});
export type T3ModelOption = z.output<typeof T3ModelOptionSchema>;

/** A chosen option value, in the `[{ id, value }]` shape T3 uses for `modelSelection.options`. */
export const T3ModelSelectionOptionSchema = z.strictObject({
  id: z.string().trim().min(1).max(T3_MODEL_OPTION_ID_MAX),
  value: T3ModelOptionValueSchema,
});
export type T3ModelSelectionOption = z.output<typeof T3ModelSelectionOptionSchema>;

export const T3ModelSelectionOptionsSchema = z.array(T3ModelSelectionOptionSchema).max(T3_MODEL_OPTIONS_MAX);

/** A provider instance, model and options for a T3 thread (`t3_thread_configure` `modelSelection`). */
export const T3ModelSelectionSchema = z.strictObject({
  providerInstanceId: z.string().trim().min(1).max(200),
  model: z.string().trim().min(1).max(200),
  options: T3ModelSelectionOptionsSchema.exactOptional(),
});
export type T3ModelSelection = z.output<typeof T3ModelSelectionSchema>;

export const T3ModelCapabilitySchema = z.strictObject({
  providerInstanceId: z.string().trim().min(1).max(200),
  driverKind: z.string().trim().min(1).max(100).exactOptional(),
  displayName: z.string().trim().min(1).max(200).exactOptional(),
  model: z.string().trim().min(1).max(200),
  label: z.string().trim().min(1).max(200).exactOptional(),
  options: z.array(T3ModelOptionSchema).max(T3_MODEL_OPTIONS_MAX).exactOptional(),
});

export type T3ModelCapability = z.output<typeof T3ModelCapabilitySchema>;

function sortedOptions(options: readonly T3ModelSelectionOption[] | undefined): T3ModelSelectionOption[] {
  return [...(options ?? [])].sort((a, b) => a.id.localeCompare(b.id));
}

/** Whether two model selections name the same provider instance, model and option values. */
export function isSameT3ModelSelection(a: T3ModelSelection, b: T3ModelSelection): boolean {
  if (a.providerInstanceId !== b.providerInstanceId || a.model !== b.model) return false;
  const left = sortedOptions(a.options);
  const right = sortedOptions(b.options);
  return (
    left.length === right.length &&
    left.every((opt, i) => {
      const other = right[i];
      return opt.id === other?.id && opt.value === other.value;
    })
  );
}

/** A short label for a model selection, e.g. `claude-opus-5-5 (claudeAgent, effort: high)`. */
export function formatT3ModelSelection(selection: {
  readonly providerInstanceId?: string | undefined;
  readonly model?: string | undefined;
  readonly options?: readonly T3ModelSelectionOption[] | undefined;
}): string {
  const model = selection.model ?? "the default model";
  const details = [
    ...(selection.providerInstanceId ? [selection.providerInstanceId] : []),
    ...sortedOptions(selection.options).map((opt) => `${opt.id}: ${String(opt.value)}`),
  ];
  return details.length > 0 ? `${model} (${details.join(", ")})` : model;
}
