import type { AgentRun, Project, Task } from "@bitig/core";
import { render, type RenderResult } from "@testing-library/react";
import { createElement } from "react";
import { Overview } from "./Overview";

export const NOW = new Date("2026-03-10T12:00:00.000Z");
export const LONG_AGO = "2026-03-01T00:00:00.000Z";

export const PROJECT_ALPHA: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Alpha",
  key: "ALP",
  description: "",
  kind: "paid",
  createdAt: LONG_AGO,
  updatedAt: LONG_AGO,
};

export function task(number: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `01940000-0000-7000-8000-${String(100 + number).padStart(12, "0")}`,
    projectId: PROJECT_ALPHA.id,
    title: `Task ${String(number)}`,
    description: "",
    status: "in_progress",
    number,
    isPublic: false,
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
    ...overrides,
  };
}

export function run(forTask: Task, state: AgentRun["state"], overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: `01940000-0000-7000-8000-${String(900 + Number(forTask.number)).padStart(12, "0")}`,
    taskId: forTask.id,
    t3ProjectId: "t3",
    threadId: `thread-${String(forTask.number)}`,
    link: `https://t3.example.test/thread-${String(forTask.number)}`,
    state,
    startedAt: "2026-03-10T10:00:00.000Z",
    updatedAt: "2026-03-10T11:00:00.000Z",
    ...overrides,
  };
}

export const WAITING = task(1, { title: "Configure billing" });
const QUESTION = task(2, { title: "Pick a database", needsHuman: "Postgres or SQLite?" });
export const BACKLOG = task(3, {
  title: "Proposed refactor",
  status: "todo",
  pendingApproval: true,
  needsHuman: "Worth it?",
});
export const DONE = task(4, { title: "Write docs", status: "done", completedAt: LONG_AGO });
export const WORKING = task(5, {
  title: "Build API",
  checklist: [
    { text: "Routes", done: true },
    { text: "Validation", done: false },
  ],
});
export const STALLED = task(6, { title: "Forgotten task" });

const TASKS = [WAITING, QUESTION, BACKLOG, DONE, WORKING, STALLED];
const RUNS = [run(WAITING, "waiting_for_approval"), run(WORKING, "working", { model: "opus" })];

export function renderOverview(props: Partial<Parameters<typeof Overview>[0]> = {}): RenderResult {
  return render(
    createElement(Overview, {
      mode: "cloudflare",
      projects: [PROJECT_ALPHA],
      tasks: TASKS,
      agentRuns: RUNS,
      activeSessions: [],
      queues: [],
      t3Connected: true,
      now: NOW,
      lastDismissedAt: LONG_AGO,
      onDismissSummary: () => Promise.resolve(NOW.toISOString()),
      ...props,
    }),
  );
}
