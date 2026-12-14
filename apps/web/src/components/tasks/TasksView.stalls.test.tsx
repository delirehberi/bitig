import type { Project, Task } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { WorkStallsProvider } from "../../domain/WorkStallsProvider";
import type { WorkStallsState } from "../../hooks/useWorkStalls";
import type { WorkStallView } from "../../services/work-stalls";
import { TasksView } from "./TasksView";

const TIMESTAMP = "2026-12-14T00:00:00.000Z";
const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  description: "",
  kind: "hobby",
  key: "BIT",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const TASK_STALLED: Task = {
  id: "01940000-0000-7000-8000-000000000011",
  projectId: PROJECT.id,
  number: 11,
  title: "Stalled API work",
  description: "",
  status: "in_progress",
  isPublic: false,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const TASK_HEALTHY: Task = {
  id: "01940000-0000-7000-8000-000000000012",
  projectId: PROJECT.id,
  number: 12,
  title: "Healthy task",
  description: "",
  status: "todo",
  isPublic: false,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const STALL: WorkStallView = {
  id: "01940000-0000-7000-8000-00000000a011",
  subject: "task",
  subjectId: TASK_STALLED.id,
  taskId: TASK_STALLED.id,
  queueId: null,
  queueEntryId: null,
  code: "run_silent",
  reason: "Agent has been silent for 20 minutes.",
  since: TIMESTAMP,
  detectedAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
  clearedAt: null,
  actions: ["restart"],
  taskCode: "BIT-11",
  taskTitle: TASK_STALLED.title,
};

function Harness() {
  const [stalledOnly, setStalledOnly] = useState(false);
  const state: WorkStallsState = {
    stalls: [STALL],
    waitingReasonByTaskId: new Map([[TASK_HEALTHY.id, "Waiting for BIT-454 to commit its changes first"]]),
    isLoading: false,
    busyStallId: null,
    actionError: null,
    actOnStall: vi.fn().mockResolvedValue(undefined),
    clearActionError: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
  };
  return (
    <WorkStallsProvider value={state}>
      <TasksView
        tasks={[TASK_STALLED, TASK_HEALTHY]}
        projects={[PROJECT]}
        isLoading={false}
        error={null}
        selectedProjectId={undefined}
        onSelectProject={vi.fn()}
        stalledOnly={stalledOnly}
        onStalledOnlyChange={setStalledOnly}
        onViewTaskChange={vi.fn()}
        onSaveTask={vi.fn()}
        onUpdateTask={vi.fn()}
        onCompleteTask={vi.fn()}
        onDeleteTask={vi.fn()}
        searchQuery=""
      />
    </WorkStallsProvider>
  );
}

describe("TasksView stalled filter and task card reasons (#BIT-457)", () => {
  it("shows Stalled badge and plain-words queue waiting reason on task cards and filters by Stalled", async () => {
    const user = userEvent.setup();
    render(<Harness />);

    expect(screen.getByText("Stalled")).toBeInTheDocument();
    expect(screen.getByText("Agent has been silent for 20 minutes.")).toBeInTheDocument();
    expect(screen.getByText("Waiting for BIT-454 to commit its changes first")).toBeInTheDocument();

    const stalledChip = screen.getByRole("button", { name: "Stalled (1)" });
    await user.click(stalledChip);

    expect(stalledChip).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Stalled API work")).toBeInTheDocument();
    expect(screen.queryByText("Healthy task")).not.toBeInTheDocument();
  });
});
