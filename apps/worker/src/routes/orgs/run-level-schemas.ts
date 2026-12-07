import {
  RunLevelDescriptionSchema,
  RunLevelKeySchema,
  RunLevelLabelSchema,
  RunLevelOrderSchema,
  T3ModelSelectionOptionsSchema,
  T3ModelSelectionSchema,
  type T3ModelSelection,
} from "@bitig/core";
import { z } from "zod";

const bindingShape = {
  hostId: z.string().trim().min(1).max(200).nullable().optional(),
  selection: T3ModelSelectionSchema.optional(),
  providerInstanceId: z.string().trim().min(1).max(200).optional(),
  model: z.string().trim().min(1).max(200).optional(),
  options: T3ModelSelectionOptionsSchema.optional(),
};

function namesModel(item: {
  selection?: T3ModelSelection | undefined;
  providerInstanceId?: string | undefined;
  model?: string | undefined;
}): boolean {
  return item.selection !== undefined || (Boolean(item.providerInstanceId) && Boolean(item.model));
}

const runLevelBindingInputSchema = z
  .object({ levelKey: RunLevelKeySchema, ...bindingShape })
  .refine(namesModel, {
    message: "Each model binding must specify selection or providerInstanceId and model",
  });

const perLevelHostBindingInputSchema = z.object(bindingShape).refine(namesModel, {
  message: "Each host model binding must specify selection or providerInstanceId and model",
});

export const putRunLevelsBodySchema = z.object({
  levels: z
    .array(
      z.object({
        key: RunLevelKeySchema,
        label: RunLevelLabelSchema,
        description: RunLevelDescriptionSchema,
        order: RunLevelOrderSchema.optional(),
        selection: T3ModelSelectionSchema.nullable().optional(),
        models: z
          .union([
            z.array(perLevelHostBindingInputSchema),
            z.record(z.string(), T3ModelSelectionSchema),
          ])
          .optional(),
      }),
    )
    .min(1, "An organisation must keep at least one run level"),
  models: z.array(runLevelBindingInputSchema).optional(),
  replacementKeys: z.record(z.string(), z.string()).optional(),
  defaultReplacementKey: z.string().trim().min(1).optional(),
  replacementKey: z.string().trim().min(1).optional(),
});

function toSelection(item: {
  selection?: T3ModelSelection | undefined;
  providerInstanceId?: string | undefined;
  model?: string | undefined;
  options?: T3ModelSelection["options"] | undefined;
}): T3ModelSelection {
  if (item.selection) {
    return item.selection;
  }
  return {
    providerInstanceId: item.providerInstanceId ?? "",
    model: item.model ?? "",
    ...(item.options ? { options: item.options } : {}),
  };
}

type RunLevelsBody = z.output<typeof putRunLevelsBodySchema>;

interface ModelBinding {
  levelKey: string;
  hostId?: string | null | undefined;
  selection: T3ModelSelection;
}

/** A level's host models, given either as a list or as a record keyed by host. */
function levelBindings(level: RunLevelsBody["levels"][number]): ModelBinding[] {
  if (!level.models) return [];
  if (Array.isArray(level.models)) {
    return level.models.map((m) => ({
      levelKey: level.key,
      hostId: m.hostId ?? null,
      selection: toSelection(m),
    }));
  }
  return Object.entries(level.models).map(([hostId, selection]) => ({
    levelKey: level.key,
    hostId: hostId === "" || hostId === "default" ? null : hostId,
    selection,
  }));
}

/** The save request, with every model binding flattened into one list when any was sent. */
export function toRunLevelsUpdate(body: RunLevelsBody) {
  const hasExplicitModels =
    body.models !== undefined || body.levels.some((l) => l.models !== undefined);
  const models = [
    ...body.levels.flatMap(levelBindings),
    ...(body.models ?? []).map((m) => ({
      levelKey: m.levelKey,
      hostId: m.hostId ?? null,
      selection: toSelection(m),
    })),
  ];
  return {
    levels: body.levels.map((l, idx) => ({
      key: l.key,
      label: l.label,
      description: l.description,
      order: l.order ?? idx,
      ...(l.selection !== undefined ? { selection: l.selection } : {}),
    })),
    ...(hasExplicitModels ? { models } : {}),
    ...(body.replacementKeys ? { replacementKeys: body.replacementKeys } : {}),
    defaultReplacementKey: body.defaultReplacementKey ?? body.replacementKey,
  };
}
