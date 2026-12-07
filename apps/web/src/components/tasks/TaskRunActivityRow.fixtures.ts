import type { AgentRun, AgentRunState, Project, T3ProjectActiveSession, Task } from "@bitig/core";
import { POSSIBLY_STUCK_AFTER_MS } from "./task-run-liveness";

export const NOW = new Date("2026-11-30T12:00:00.000Z");
export const FIVE_MIN_AGO = new Date(NOW.getTime() - 5 * 60_000).toISOString();
export const FIFTEEN_MIN_AGO = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS - 5 * 60_000).toISOString();
export const ONE_HOUR_AGO = new Date(NOW.getTime() - 60 * 60_000).toISOString();

export const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  key: "BIT",
  description: "",
  kind: "paid",
  createdAt: ONE_HOUR_AGO,
  updatedAt: ONE_HOUR_AGO,
};

export function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "01940000-0000-7000-8000-000000000021",
    projectId: PROJECT.id,
    title: "Live activity indicator",
    description: "Show when the agent is working",
    status: "in_progress",
    number: 253,
    isPublic: false,
    createdAt: ONE_HOUR_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}

export function makeRun(taskId: string, state: AgentRunState, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000099",
    taskId,
    t3ProjectId: "t3-proj",
    threadId: "thread-253",
    state,
    model: "claude-opus-5-5",
    providerInstanceId: "claudeAgent",
    link: "https://t3.example.test/threads/thread-253",
    startedAt: ONE_HOUR_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}

export function makeSession(
  run: AgentRun,
  state: T3ProjectActiveSession["state"],
  updatedAt: string,
): T3ProjectActiveSession {
  return {
    threadId: run.threadId,
    projectId: PROJECT.id,
    t3ProjectId: run.t3ProjectId,
    state,
    taskId: run.taskId,
    updatedAt,
  };
}
