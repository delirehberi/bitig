import { render, screen, within } from "@testing-library/react";
import type { WorkQueueEntryState, WorkQueueState } from "@bitig/core";
import { describe, expect, it } from "vitest";
import type { WorkQueueEntryView, WorkQueueView } from "../../services/work-queue";
import { StatusChips } from "./StatusChips";

const NOW = "2026-03-10T12:00:00.000Z";
const NO_COUNTS = { waitingOnYou: 0, awaitingApproval: 0, stalled: 0 };

function queue(state: WorkQueueState, entryStates: readonly WorkQueueEntryState[]): WorkQueueView {
  return {
    id: `queue-${state}`,
    orgId: "org",
    createdBy: "tester",
    prompt: "Queue",
    state,
    createdAt: NOW,
    updatedAt: NOW,
    entries: entryStates.map(
      (entryState, index): WorkQueueEntryView => ({
        id: `entry-${state}-${String(index)}`,
        queueId: `queue-${state}`,
        taskId: `task-${String(index)}`,
        position: index,
        lane: "project-a",
        state: entryState,
        waitingReason: null,
        resolvedSelection: null,
        umbrellaTaskId: null,
        createdAt: NOW,
        updatedAt: NOW,
      }),
    ),
  };
}

function chip(name: string): HTMLElement {
  return screen.getByRole("link", { name: new RegExp(`^${name}\\s*\\d+$`) });
}

describe("StatusChips", () => {
  it("shows each count and highlights Needs you while something waits on the person", () => {
    render(
      <StatusChips
        needsYou={{ waitingOnYou: 3, awaitingApproval: 2, stalled: 1 }}
        working={4}
        queues={[queue("active", ["waiting", "ready", "ready", "running", "done"])]}
      />,
    );

    expect(within(screen.getByRole("navigation", { name: "Status" })).getAllByRole("link")).toHaveLength(5);
    expect(chip("Needs you")).toHaveTextContent("3");
    expect(chip("Approval")).toHaveTextContent("2");
    expect(chip("Working")).toHaveTextContent("4");
    expect(chip("Queued")).toHaveTextContent("3");
    expect(chip("Stalled")).toHaveTextContent("1");
    expect(chip("Needs you")).toHaveAttribute("data-highlight", "true");
    expect(chip("Approval")).not.toHaveAttribute("data-highlight");
  });

  it("does not highlight Needs you when nothing waits on the person", () => {
    render(<StatusChips needsYou={NO_COUNTS} working={0} queues={[]} />);

    expect(chip("Needs you")).toHaveTextContent("0");
    expect(chip("Needs you")).not.toHaveAttribute("data-highlight");
  });

  it("counts queued entries only in open queues", () => {
    render(
      <StatusChips
        needsYou={NO_COUNTS}
        working={0}
        queues={[queue("paused", ["waiting"]), queue("done", ["waiting"]), queue("cancelled", ["ready"])]}
      />,
    );

    expect(chip("Queued")).toHaveTextContent("1");
  });

  it("scrolls the group chips to their section and links Queued to the queue page", () => {
    render(<StatusChips needsYou={{ waitingOnYou: 1, awaitingApproval: 1, stalled: 1 }} working={1} queues={[]} />);

    expect(chip("Needs you")).toHaveAttribute("href", "#needs-you-waiting-heading");
    expect(chip("Approval")).toHaveAttribute("href", "#needs-you-approval-heading");
    expect(chip("Working")).toHaveAttribute("href", "#working-now-heading");
    expect(chip("Stalled")).toHaveAttribute("href", "#stalled-heading");
    expect(chip("Queued")).toHaveAttribute("href", "/queue");
  });
});
