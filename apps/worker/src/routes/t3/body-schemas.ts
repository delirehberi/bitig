import {
  MAX_PARALLEL_CHILDREN_MAX,
  MAX_PARALLEL_CHILDREN_MIN,
  RunLevelKeySchema,
  RunProfileConfidenceSchema,
  RunProfileEffortSchema,
  RunProfileReasonSchema,
  RunProfileTouchesSchema,
  T3ModelSelectionSchema,
} from "@bitig/core";
import { z } from "zod";

export const PutTaskRunProfileBodySchema = z.strictObject({
  level: RunLevelKeySchema.nullable().exactOptional(),
  effort: RunProfileEffortSchema.nullable().exactOptional(),
  selection: T3ModelSelectionSchema.nullable().exactOptional(),
  touches: RunProfileTouchesSchema.nullable().exactOptional(),
  parallelSafe: z.boolean().nullable().exactOptional(),
  reason: RunProfileReasonSchema.nullable().exactOptional(),
  confidence: RunProfileConfidenceSchema.nullable().exactOptional(),
});

export const PutProjectRunSettingsBodySchema = z.strictObject({
  defaultRunLevel: RunLevelKeySchema.nullable().exactOptional(),
  defaultLevel: RunLevelKeySchema.nullable().exactOptional(),
  serialPaths: RunProfileTouchesSchema.exactOptional(),
  maxParallelChildren: z
    .number()
    .int()
    .min(MAX_PARALLEL_CHILDREN_MIN)
    .max(MAX_PARALLEL_CHILDREN_MAX)
    .exactOptional(),
});
