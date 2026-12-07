import { vi, type Mock } from "vitest";
import type { AgentRun, AgentRunState, Project, Task } from "@bitig/core";

export const NOW = new Date("2026-11-30T12:00:00.000Z");
export const FIVE_MIN_AGO = new Date(NOW.getTime() - 5 * 60_000).toISOString();
export const TWENTY_MIN_AGO = new Date(NOW.getTime() - 20 * 60_000).toISOString();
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
    id: "01940000-0000-7000-8000-000000000252",
    projectId: PROJECT.id,
    title: "Show turn ended badge",
    description: "Distinguish a finished run on an open task",
    status: "in_progress",
    number: 252,
    isPublic: false,
    createdAt: ONE_HOUR_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}

export function makeRun(taskId: string, state: AgentRunState, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000952",
    taskId,
    t3ProjectId: "t3-proj",
    threadId: "thread-252",
    state,
    model: "claude-haiku-5-5",
    providerInstanceId: "claudeAgent",
    link: "https://t3.example.test/threads/thread-252",
    startedAt: ONE_HOUR_AGO,
    updatedAt: TWENTY_MIN_AGO,
    ...overrides,
  };
}

export const cardHandlers: Record<"onView" | "onEdit" | "onDelete" | "onComplete" | "onStatusChange", Mock> = {
  onView: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onComplete: vi.fn(),
  onStatusChange: vi.fn(),
};
