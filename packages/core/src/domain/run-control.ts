import { z } from "zod";
import type { AgentRun } from "./t3";

export const RUN_CONTROL_TEXT_MAX = 2000;
export const RunControlInputSchema = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("steer"), runId: z.string().min(1), requestId: z.uuid(), text: z.string().trim().min(1).max(RUN_CONTROL_TEXT_MAX) }),
  z.strictObject({ action: z.enum(["pause", "resume", "stop"]), runId: z.string().min(1), requestId: z.uuid() }),
]);
export type RunControlInput = z.output<typeof RunControlInputSchema>;

export function runPauseLabel(run: Pick<AgentRun, "pauseRequested" | "state">): string | undefined {
  if (!run.pauseRequested) return undefined;
  if (run.state === "finished" || run.state === "stopped") return "Paused";
  return "Stopping after current step";
}
