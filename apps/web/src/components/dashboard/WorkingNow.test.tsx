import { render, screen, within } from "@testing-library/react";
import type { Project, Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import type { ResolvedProjectActiveSession } from "../projects/activeSessions";
import { WorkingNow } from "./WorkingNow";

const NOW = new Date("2026-03-10T12:00:00.000Z");
const STARTED = "2026-03-10T11:00:00.000Z";
const PROJECT_ID = "01940000-0000-7000-8000-000000000001";
const DONE_TASK_ID = "01940000-0000-7000-8000-000000000101";
const OPEN_TASK_ID = "01940000-0000-7000-8000-000000000102";

const PROJECT: Project = {
  id: PROJECT_ID,
  name: "Alpha",
  key: "ALP",
  description: "",
  kind: "paid",
  createdAt: STARTED,
  updatedAt: STARTED,
};

function task(id: string, status: Task["status"]): Task {
  return {
    id,
    projectId: PROJECT_ID,
    title: `Task ${id}`,
    description: "",
    status,
    number: 1,
    isPublic: false,
    createdAt: STARTED,
    updatedAt: STARTED,
  };
}

function session(taskId: string, taskCode: string): ResolvedProjectActiveSession {
  return {
    threadId: `thread-${taskId}`,
    projectId: PROJECT_ID,
    taskId,
    taskCode,
    state: "working",
    title: `Work on ${taskCode}`,
    startedAt: STARTED,
    updatedAt: STARTED,
  };
}

function renderWorkingNow(tasks: Task[], sessions: ResolvedProjectActiveSession[]) {
  return render(<WorkingNow sessions={sessions} projects={[PROJECT]} tasks={tasks} now={NOW} />);
}

function rowFor(taskCode: string): HTMLElement {
  const row = screen.getByRole("link", { name: `${taskCode} Work on ${taskCode}` }).closest("li");
  if (row === null) throw new Error(`no working row for ${taskCode}`);
  return row;
}

describe("WorkingNow", () => {
  it("shows a 'marked done' chip on the row of a task that is already marked done", () => {
    renderWorkingNow(
      [task(DONE_TASK_ID, "done"), task(OPEN_TASK_ID, "in_progress")],
      [session(DONE_TASK_ID, "ALP-1"), session(OPEN_TASK_ID, "ALP-2")],
    );

    expect(within(rowFor("ALP-1")).getByText("marked done")).toBeInTheDocument();
    expect(within(rowFor("ALP-2")).queryByText("marked done")).not.toBeInTheDocument();
  });
});
