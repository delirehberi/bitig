import { z } from "zod";
import { TimestampSchema } from "./schemas";

export const DEFAULT_RUN_IDLE_MS = 10 * 60_000;
const StuckReasonSchema = z.enum(["idle", "command_loop", "edit_loop", "slow_step"]);
export const RunStuckSchema = z.strictObject({
  reason: StuckReasonSchema,
  summary: z.string().trim().min(1).max(500),
  lines: z.array(z.string().max(200)).max(5),
  /**
   * For `idle`: the last T3 event that began this silent period. One milestone is recorded per
   * distinct value, so a run that recovers and goes silent again gets a new milestone (BIT-393).
   */
  since: TimestampSchema.exactOptional(),
});
export type RunStuck = z.output<typeof RunStuckSchema>;

export function isRunIdle(
  state: string,
  lastEventAt: string | undefined,
  now: number,
  thresholdMs = DEFAULT_RUN_IDLE_MS,
): boolean {
  return state === "working" && lastEventAt !== undefined && now - Date.parse(lastEventAt) > thresholdMs;
}

/**
 * Whether a working run is confirmed silent. The sweep sets `silentSince` only after a successful T3
 * read that shows the thread idle, and any state change clears it (BIT-393). A stored event time
 * alone is never enough, so a run that just returned to working is not silent.
 */
export function isRunSilent(run: { readonly state: string; readonly silentSince?: string | undefined }): boolean {
  return run.state === "working" && run.silentSince !== undefined;
}
