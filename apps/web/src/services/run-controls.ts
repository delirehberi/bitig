import {
  AgentRunSchema,
  RunMilestoneSchema,
  type AgentRun,
  type RunControlInput,
  type RunMilestone,
} from "@bitig/core";
import { dispatchRealtimeEvent } from "../hooks/useRealtime";
import { isRecord, request } from "./run-orchestration";

interface RunControlResponse {
  run: AgentRun;
  milestone: RunMilestone;
}

export async function sendRunControl(taskId: string, input: RunControlInput, signal: AbortSignal): Promise<void> {
  const result = await request(
    `/api/tasks/${encodeURIComponent(taskId)}/t3-run/control`,
    { method: "POST", body: input, signal, withActiveOrg: true, fallback: "Could not control this run" },
    (body: unknown): body is RunControlResponse =>
      isRecord(body) &&
      AgentRunSchema.safeParse(body.run).success &&
      RunMilestoneSchema.safeParse(body.milestone).success,
  );
  dispatchRealtimeEvent({ type: "agent_run.updated", run: result.run });
  dispatchRealtimeEvent({ type: "run_milestone.saved", milestone: result.milestone });
}
