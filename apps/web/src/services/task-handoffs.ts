import { TaskHandoffSchema, handoffNextRoleSlug, type TaskHandoff } from "@bitig/core";
import { request } from "./run-orchestration";

function isHistory(body: unknown): body is { handoffs: TaskHandoff[] } {
  return (
    typeof body === "object" &&
    body !== null &&
    "handoffs" in body &&
    Array.isArray(body.handoffs) &&
    body.handoffs.every((item: unknown) => TaskHandoffSchema.safeParse(item).success)
  );
}

function isConfirmed(body: unknown): body is { handoff: TaskHandoff } {
  return (
    typeof body === "object" && body !== null && "handoff" in body && TaskHandoffSchema.safeParse(body.handoff).success
  );
}

export async function getTaskHandoffs(taskId: string, signal: AbortSignal): Promise<TaskHandoff[]> {
  const response = await request(
    `/api/tasks/${encodeURIComponent(taskId)}/handoffs`,
    {
      withActiveOrg: true,
      signal,
      fallback: "Could not load handoffs",
    },
    isHistory,
  );
  return response.handoffs;
}

export async function confirmTaskHandoff(
  taskId: string,
  handoff: TaskHandoff,
  signal: AbortSignal,
): Promise<TaskHandoff> {
  const response = await request(
    `/api/tasks/${encodeURIComponent(taskId)}/handoffs/confirm`,
    {
      method: "POST",
      withActiveOrg: true,
      signal,
      fallback: "Could not confirm handoff",
      body: { handoffId: handoff.id, nextRole: handoffNextRoleSlug(handoff) },
    },
    isConfirmed,
  );
  return response.handoff;
}
