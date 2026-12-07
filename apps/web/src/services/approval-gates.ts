/** Approval gate settings (#BIT-288): project defaults and per-task overrides. */
import {
  ApprovalGateSettingsSchema,
  TaskApprovalGatesSchema,
  type ApprovalGateSettings,
  type TaskApprovalGates,
} from "@bitig/core";
import { isRecord, request } from "./run-orchestration";

function isProjectGates(body: unknown): body is { gates: ApprovalGateSettings } {
  return isRecord(body) && ApprovalGateSettingsSchema.safeParse(body.gates).success;
}

function isTaskGates(body: unknown): body is TaskApprovalGates {
  return TaskApprovalGatesSchema.safeParse(body).success;
}

function projectPath(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/approval-gates`;
}

function taskPath(taskId: string): string {
  return `/api/tasks/${encodeURIComponent(taskId)}/approval-gates`;
}

export async function fetchProjectApprovalGates(projectId: string, signal: AbortSignal): Promise<ApprovalGateSettings> {
  const body = await request(
    projectPath(projectId),
    {
      signal,
      withActiveOrg: true,
      fallback: "Could not load approval gates",
    },
    isProjectGates,
  );
  return body.gates;
}

export async function saveProjectApprovalGates(
  projectId: string,
  gates: ApprovalGateSettings,
): Promise<ApprovalGateSettings> {
  const body = await request(
    projectPath(projectId),
    {
      method: "PUT",
      body: { gates },
      withActiveOrg: true,
      fallback: "Could not save approval gates",
    },
    isProjectGates,
  );
  return body.gates;
}

export function fetchTaskApprovalGates(taskId: string, signal: AbortSignal): Promise<TaskApprovalGates> {
  return request(
    taskPath(taskId),
    { signal, withActiveOrg: true, fallback: "Could not load approval gates" },
    isTaskGates,
  );
}

export function saveTaskApprovalGates(taskId: string, gates: ApprovalGateSettings): Promise<TaskApprovalGates> {
  return request(
    taskPath(taskId),
    {
      method: "PUT",
      body: { gates },
      withActiveOrg: true,
      fallback: "Could not save approval gates",
    },
    isTaskGates,
  );
}
