/**
 * The run log (#BIT-286): a T3 thread's transcript as Bitig shows it on demand. Nothing here is
 * stored; the worker reads it from T3 page by page and the web app keeps it while the drawer is open.
 */
import { z } from "zod";
import { IdSchema, TimestampSchema } from "./schemas";

export const RUN_LOG_KINDS = [
  "user",
  "assistant",
  "command",
  "edit",
  "read",
  "thinking",
  "waiting",
  "other",
] as const;
export type RunLogKind = (typeof RUN_LOG_KINDS)[number];

export const RUN_LOG_LABEL_MAX = 200;
export const RUN_LOG_TEXT_MAX = 2000;

export const RunLogEntrySchema = z.strictObject({
  position: z.number().int().nonnegative(),
  kind: z.enum(RUN_LOG_KINDS),
  label: z.string().trim().min(1).max(RUN_LOG_LABEL_MAX),
  text: z.string().max(RUN_LOG_TEXT_MAX).exactOptional(),
  at: TimestampSchema,
});
export type RunLogEntry = z.output<typeof RunLogEntrySchema>;

export const RunLogPageSchema = z.strictObject({
  /** The run whose thread was read; `null` when the task has never had a run. */
  runId: IdSchema.nullable(),
  entries: z.array(RunLogEntrySchema),
  /** Pass as `after` to read the next page; `null` when the page reached the end. */
  nextPosition: z.number().int().nonnegative().nullable(),
  hasMore: z.boolean(),
});
export type RunLogPage = z.output<typeof RunLogPageSchema>;
