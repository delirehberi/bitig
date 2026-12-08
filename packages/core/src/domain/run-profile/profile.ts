import { z } from "zod";
import { parseOrThrow } from "../errors";
import { T3ModelSelectionSchema } from "../t3/models";
import { RunLevelKeySchema } from "./levels";
import { normalizePathGlob } from "./normalize";

const RUN_PROFILE_SOURCES = ["manual", "agent", "router"] as const;
export type RunProfileSource = (typeof RUN_PROFILE_SOURCES)[number];

const RUN_PROFILE_TOUCHES_MAX_COUNT = 100;
const RUN_PROFILE_PATH_GLOB_MAX = 512;
const RUN_PROFILE_REASON_MAX = 1000;
const RunProfileSourceSchema = z.enum(RUN_PROFILE_SOURCES);
const RunProfilePathGlobSchema = z
  .string()
  .transform(normalizePathGlob)
  .pipe(
    z
      .string()
      .min(1, "Path glob must not be empty")
      .max(RUN_PROFILE_PATH_GLOB_MAX)
      .refine((glob) => !glob.split("/").includes(".."), {
        message: "Path glob must not contain '..' segments",
      }),
  );

export const RunProfileTouchesSchema = z
  .array(RunProfilePathGlobSchema)
  .max(RUN_PROFILE_TOUCHES_MAX_COUNT)
  .transform((globs) => [...new Set(globs)]);

export const RunProfileEffortSchema = z.string().trim().min(1).max(64);
export const RunProfileReasonSchema = z.string().trim().min(1).max(RUN_PROFILE_REASON_MAX);
export const RunProfileConfidenceSchema = z.number().min(0).max(1);

/**
 * Per-task run profile (#BIT-184, #BIT-187):
 * - `level`: organisation run level key
 * - `effort`: optional effort value suggested or chosen for the level's model
 * - `selection`: explicit model override
 * - `touches`: declared path globs the task modifies
 * - `parallelSafe`: whether the task is safe to run alongside siblings when paths do not overlap
 * - `source`: who set the profile (`"manual" | "agent" | "router"`)
 * - `reason`: human-readable explanation for why this level/profile was chosen
 * - `confidence`: optional router confidence in `[0, 1]`
 */
export const TaskRunProfileSchema = z.strictObject({
  level: RunLevelKeySchema.exactOptional(),
  effort: RunProfileEffortSchema.exactOptional(),
  selection: T3ModelSelectionSchema.exactOptional(),
  touches: RunProfileTouchesSchema.exactOptional(),
  parallelSafe: z.boolean().exactOptional(),
  source: RunProfileSourceSchema,
  reason: RunProfileReasonSchema.exactOptional(),
  confidence: RunProfileConfidenceSchema.exactOptional(),
});

export type TaskRunProfile = z.output<typeof TaskRunProfileSchema>;

/**
 * Agent-facing input schema for `runProfile` on `add_task` / `update_task`, where `source`
 * defaults to `"agent"` when omitted.
 */
export const UpsertTaskRunProfileInputSchema = z.strictObject({
  level: RunLevelKeySchema.exactOptional(),
  effort: RunProfileEffortSchema.exactOptional(),
  selection: T3ModelSelectionSchema.exactOptional(),
  touches: RunProfileTouchesSchema.exactOptional(),
  parallelSafe: z.boolean().exactOptional(),
  source: RunProfileSourceSchema.default("agent"),
  reason: RunProfileReasonSchema.exactOptional(),
  confidence: RunProfileConfidenceSchema.exactOptional(),
});

/** Whether changing a task's run profile from `existing` to `incoming` is allowed (`manual` is never overwritten by `agent` or `router`). */
export function canOverwriteRunProfile(
  existing: Pick<TaskRunProfile, "source"> | null | undefined,
  incomingSource: RunProfileSource,
): boolean {
  if (!existing) return true;
  if (incomingSource === "manual") return true;
  if (existing.source === "manual") return false;
  if (existing.source === "agent" && incomingSource === "router") return false;
  return true;
}
/** Validate and parse a `TaskRunProfile` or throw `ValidationError`. */
export function parseTaskRunProfile(input: unknown, context = "taskRunProfile"): TaskRunProfile {
  return parseOrThrow(TaskRunProfileSchema, input, context);
}
