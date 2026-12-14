import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkStallView } from "../services/work-stalls";
import { renderOverview, STALLED, WORKING } from "./overview-test-helpers";

const DETECTED_AT = "2026-12-14T01:00:00.000Z";

function makeWorkStall(overrides: Partial<WorkStallView> = {}): WorkStallView {
  return {
    id: "01940000-0000-7000-8000-00000000a101",
    subject: "task",
    subjectId: WORKING.id,
    taskId: WORKING.id,
    queueId: null,
    queueEntryId: null,
    code: "run_silent",
    reason: "Agent has been silent for 25 minutes.",
    since: DETECTED_AT,
    detectedAt: DETECTED_AT,
    updatedAt: DETECTED_AT,
    clearedAt: null,
    actions: ["restart"],
    taskCode: "ALP-5",
    taskTitle: WORKING.title,
    ...overrides,
  };
}

describe("Overview server-detected work stalls (#BIT-457)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app");
  });

  it("shows stalled count on StatusChips and NeedsYou, renders reason/link, and wires action buttons", async () => {
    const user = userEvent.setup();
    const onStallAction = vi.fn();
    const taskStall = makeWorkStall();
    const queueStall: WorkStallView = {
      id: "01940000-0000-7000-8000-00000000a102",
      subject: "queue",
      subjectId: "01940000-0000-7000-8000-00000000f001",
      taskId: null,
      queueId: "01940000-0000-7000-8000-00000000f001",
      queueEntryId: null,
      code: "queue_no_progress",
      reason: "Queue made no progress for 30 minutes.",
      since: DETECTED_AT,
      detectedAt: DETECTED_AT,
      updatedAt: DETECTED_AT,
      clearedAt: null,
      actions: ["remove"],
    };

    renderOverview({
      tasks: [WORKING],
      agentRuns: [],
      workStalls: [taskStall, queueStall],
      onStallAction,
    });

    const summary = screen.getByRole("navigation", { name: "Status" });
    expect(within(summary).getByRole("link", { name: /Stalled\s*2/ })).toBeInTheDocument();

    const stalledGroup = screen.getByRole("region", { name: "Stalled" });
    expect(within(stalledGroup).getByText("Agent has been silent for 25 minutes.")).toBeInTheDocument();
    expect(within(stalledGroup).getByText("Queue made no progress for 30 minutes.")).toBeInTheDocument();
    expect(within(stalledGroup).getByRole("link", { name: "ALP-5 Build API" })).toHaveAttribute(
      "href",
      "/app?task=ALP-5",
    );
    expect(within(stalledGroup).getByRole("link", { name: "Work queue" })).toHaveAttribute("href", "/queue");

    await user.click(within(stalledGroup).getByRole("button", { name: "Restart" }));
    expect(onStallAction).toHaveBeenCalledWith(taskStall.id, "restart");

    await user.click(within(stalledGroup).getByRole("button", { name: "Remove" }));
    expect(onStallAction).toHaveBeenCalledWith(queueStall.id, "remove");
  });

  it("does not duplicate a task that is both server-stalled and client-idle", () => {
    const serverStall = makeWorkStall({
      subjectId: STALLED.id,
      taskId: STALLED.id,
      taskCode: "ALP-4",
      taskTitle: STALLED.title,
      reason: "Agent session ended before finishing.",
    });

    renderOverview({
      tasks: [STALLED],
      agentRuns: [],
      workStalls: [serverStall],
    });

    const stalledGroup = screen.getByRole("region", { name: "Stalled" });
    expect(within(stalledGroup).getAllByRole("listitem")).toHaveLength(1);
    expect(within(stalledGroup).getByText("Agent session ended before finishing.")).toBeInTheDocument();
  });
});
