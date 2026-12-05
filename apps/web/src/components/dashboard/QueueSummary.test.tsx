import { render, screen } from "@testing-library/react";
import type { WorkQueueEntryState, WorkQueueState } from "@bitig/core";
import { describe, expect, it } from "vitest";
import type { WorkQueueEntryView, WorkQueueView } from "../../services/work-queue";
import { QueueSummary } from "./QueueSummary";

const NOW = "2026-03-10T12:00:00.000Z";
const EARLIER = "2026-03-10T11:00:00.000Z";

function entry(
  index: number,
  state: WorkQueueEntryState,
  overrides: Partial<WorkQueueEntryView> = {},
): WorkQueueEntryView {
  return {
    id: `entry-${String(index)}`,
    queueId: "queue",
    taskId: `task-${String(index)}`,
    position: index,
    lane: "project-a",
    state,
    waitingReason: null,
    resolvedSelection: null,
    umbrellaTaskId: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function queue(
  id: string,
  state: WorkQueueState,
  entries: readonly WorkQueueEntryView[] = [],
  updatedAt = NOW,
): WorkQueueView {
  return {
    id,
    orgId: "org",
    createdBy: "tester",
    prompt: `Work on ${id}`,
    state,
    createdAt: EARLIER,
    updatedAt,
    entries,
  };
}

describe("QueueSummary", () => {
  it("shows the queue name, lane progress and a link to the queue page", () => {
    const entries = [
      entry(1, "done"),
      entry(2, "done"),
      entry(3, "running", { lane: "project-b" }),
      entry(4, "waiting", { lane: "project-b" }),
      entry(5, "waiting"),
    ];
    render(<QueueSummary queues={[queue("q1", "active", entries)]} />);

    expect(screen.getByRole("heading", { name: "Work on q1" })).toBeInTheDocument();
    expect(screen.getByText("2 of 5 done · 2 lanes")).toBeInTheDocument();
    const progress = screen.getByRole("progressbar", { name: "Queue progress" });
    expect(progress).toHaveAttribute("aria-valuenow", "2");
    expect(progress).toHaveAttribute("aria-valuemax", "5");
    expect(screen.getByRole("link", { name: "Open →" })).toHaveAttribute("href", "/queue");
  });

  it("uses the singular lane word for a single lane", () => {
    render(<QueueSummary queues={[queue("q1", "active", [entry(1, "done")])]} />);

    expect(screen.getByText("1 of 1 done · 1 lane")).toBeInTheDocument();
  });

  it("leaves out skipped entries and counts a retried task once, by its latest attempt", () => {
    const entries = [
      entry(1, "skipped"),
      entry(2, "failed", { taskId: "task-x" }),
      entry(3, "done", { taskId: "task-x" }),
    ];
    render(<QueueSummary queues={[queue("q1", "active", entries)]} />);

    expect(screen.getByText("1 of 1 done · 1 lane")).toBeInTheDocument();
  });

  it("shows an empty bar when every entry was skipped", () => {
    render(<QueueSummary queues={[queue("q1", "active", [entry(1, "skipped")])]} />);

    expect(screen.getByText("0 of 0 done · 0 lanes")).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Queue progress" })).toHaveAttribute("aria-valuemax", "0");
  });

  it("prefers an active queue over a paused one", () => {
    render(
      <QueueSummary
        queues={[queue("paused", "paused", [entry(1, "done")], NOW), queue("active", "active", [], EARLIER)]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Work on active" })).toBeInTheDocument();
  });

  it("falls back to the most recently updated open queue and ignores closed ones", () => {
    render(
      <QueueSummary
        queues={[
          queue("old", "planning", [], EARLIER),
          queue("new", "paused", [], NOW),
          queue("finished", "done", [], "2026-03-10T13:00:00.000Z"),
        ]}
      />,
    );

    expect(screen.getByRole("heading", { name: "Work on new" })).toBeInTheDocument();
  });

  it("prompts to start work when no queue is open", () => {
    render(<QueueSummary queues={[queue("q1", "done", [entry(1, "done")])]} />);

    expect(screen.getByText("No queue running")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Start work" })).toHaveAttribute("href", "/queue?new=1");
  });
});
