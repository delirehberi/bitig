import type { Project, ProjectT3Thread, T3ThreadMessage, Task } from "@bitig/core";

export const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  key: "BIT",
  description: "",
  kind: "hobby",
  createdAt: "2026-11-03T09:00:00.000Z",
  updatedAt: "2026-11-03T09:00:00.000Z",
};

export const THREAD: ProjectT3Thread = {
  id: "01940000-0000-7000-8000-0000000000aa",
  projectId: PROJECT.id,
  hostId: "host-1",
  t3ProjectId: "t3-bitig",
  threadId: "t3-thread-1",
  title: "Plan the screen",
  state: "finished",
  workspaceStrategy: "root",
  mode: "planning",
  startedAt: "2026-11-03T10:00:00.000Z",
  updatedAt: "2026-11-03T10:30:00.000Z",
};

export function at(minute: number): string {
  return `2026-11-03T10:${String(minute).padStart(2, "0")}:00.000Z`;
}

export function message(position: number, role: T3ThreadMessage["role"], minute: number): T3ThreadMessage {
  return { position, role, text: `message ${String(position)}`, truncated: false, updatedAt: at(minute) };
}

export function draft(number: number, minute: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `01940000-0000-7000-8000-00000000010${String(number)}`,
    projectId: PROJECT.id,
    number,
    title: `Draft ${String(number)}`,
    description: "",
    status: "todo",
    pendingApproval: true,
    isPublic: false,
    sourceThreadId: THREAD.id,
    createdAt: at(minute),
    updatedAt: at(minute),
    ...overrides,
  };
}
