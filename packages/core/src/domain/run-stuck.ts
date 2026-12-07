import { z } from "zod";

export const DEFAULT_RUN_IDLE_MS = 10 * 60_000;
const StuckReasonSchema = z.enum(["idle", "command_loop", "edit_loop", "slow_step"]);
export const RunStuckSchema = z.strictObject({
  reason: StuckReasonSchema,
  summary: z.string().trim().min(1).max(500),
  lines: z.array(z.string().max(200)).max(5),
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
