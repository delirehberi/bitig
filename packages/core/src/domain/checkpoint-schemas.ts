import { z } from "zod";
import {
  CHECKPOINT_STATUSES,
  CHECKPOINT_SUMMARY_MAX,
  CHECKPOINT_INSTRUCTIONS_MAX,
  CHECKPOINT_ITEMS_MAX,
  CHECKPOINT_ARTIFACT_MAX,
  CHECKPOINT_VALUE_MAX,
  CHECKPOINT_KEY_MAX,
  TASK_ACTOR_MAX,
} from "./constants";

/** Domain IDs are UUIDv7 strings. Validating them here also closes off path
 * traversal for adapters that map IDs onto filesystem paths. */
export const IdSchema = z.uuidv7();

/** ISO 8601 UTC timestamp; offsets other than `Z` are rejected. */
export const TimestampSchema = z.iso.datetime();

/** Name of the LLM or actor that touched a task, e.g. `claude` or `antigravity`. */
export const TaskActorSchema = z.string().trim().min(1).max(TASK_ACTOR_MAX);

export const CheckpointStatusSchema = z.enum(CHECKPOINT_STATUSES);
const CheckpointValueSchema = z.union([z.string().max(CHECKPOINT_VALUE_MAX), z.number(), z.boolean(), z.null()]);
const CheckpointMapSchema = z
  .record(z.string().min(1).max(CHECKPOINT_KEY_MAX), CheckpointValueSchema)
  .refine((value) => Object.keys(value).length <= CHECKPOINT_ITEMS_MAX, "Too many checkpoint metadata fields");
export const StateSnapshotSchema = z.strictObject({
  summary: z.string().trim().min(1).max(CHECKPOINT_SUMMARY_MAX),
  modifiedArtifacts: z.array(z.string().trim().min(1).max(CHECKPOINT_ARTIFACT_MAX)).max(CHECKPOINT_ITEMS_MAX),
  decisionsMade: z.array(z.string().trim().min(1).max(CHECKPOINT_VALUE_MAX)).max(CHECKPOINT_ITEMS_MAX),
  blockersOrErrors: z.union([z.string().max(CHECKPOINT_INSTRUCTIONS_MAX), CheckpointMapSchema]).exactOptional(),
  nextStepInstructions: z.string().trim().min(1).max(CHECKPOINT_INSTRUCTIONS_MAX),
  metadata: CheckpointMapSchema.exactOptional(),
});
export const SaveCheckpointInputSchema = z.strictObject({
  taskId: IdSchema,
  stepIndex: z.number().int().nonnegative(),
  status: CheckpointStatusSchema,
  stateSnapshot: StateSnapshotSchema,
});
export const CheckpointSchema = SaveCheckpointInputSchema.extend({
  id: IdSchema,
  createdAt: TimestampSchema,
  /** Actor that first saved this step; absent on checkpoints saved before attribution existed. */
  createdBy: TaskActorSchema.exactOptional(),
});
