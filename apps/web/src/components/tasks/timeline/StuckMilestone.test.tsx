import type { AgentRun, RunMilestone } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendRunControl } from "../../../services/run-controls";
import { MilestoneRow } from "./MilestoneRow";

vi.mock("../../../services/run-controls", () => ({ sendRunControl: vi.fn() }));
const AT = "2026-12-03T12:00:00.000Z";
const RUN: AgentRun = {
  id: "01940000-0000-7000-8000-000000000001",
  taskId: "01940000-0000-7000-8000-000000000002",
  t3ProjectId: "project",
  threadId: "thread",
  state: "working",
  startedAt: AT,
  updatedAt: AT,
};
const MILESTONE: RunMilestone = {
  id: "01940000-0000-7000-8000-000000000003",
  taskId: RUN.taskId,
  runId: RUN.id,
  runStartedAt: AT,
  createdAt: AT,
  updatedAt: AT,
  detail: { kind: "stuck", reason: "idle", summary: "No T3 events", lines: ["Last event: noon"] },
};

describe("stuck milestone controls", () => {
  beforeEach(() => {
    vi.mocked(sendRunControl).mockReset().mockResolvedValue(undefined);
  });

  it("offers steering and stopping directly on the collapsed alert", async () => {
    const user = userEvent.setup();
    render(
      <ul>
        <MilestoneRow milestone={MILESTONE} run={RUN} />
      </ul>,
    );
    expect(screen.getByRole("button", { name: "Steer" })).toBeDisabled();
    await user.type(screen.getByRole("textbox", { name: "Steering instructions" }), "Try another approach");
    await user.click(screen.getByRole("button", { name: "Steer" }));
    expect(sendRunControl).toHaveBeenLastCalledWith(
      RUN.taskId,
      expect.objectContaining({ action: "steer", text: "Try another approach", runId: RUN.id }),
      expect.any(AbortSignal),
    );
    await user.click(screen.getByRole("button", { name: "Stop run" }));
    expect(sendRunControl).toHaveBeenLastCalledWith(
      RUN.taskId,
      expect.objectContaining({ action: "stop", runId: RUN.id }),
      expect.any(AbortSignal),
    );
  });

  it("does not offer controls for a terminal or replaced run", () => {
    const { rerender } = render(
      <ul>
        <MilestoneRow milestone={MILESTONE} run={{ ...RUN, state: "finished" }} />
      </ul>,
    );
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    rerender(
      <ul>
        <MilestoneRow milestone={MILESTONE} run={{ ...RUN, id: "other-run" }} />
      </ul>,
    );
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("surfaces control errors without hiding the alert", async () => {
    vi.mocked(sendRunControl).mockRejectedValueOnce(new Error("Run already finished"));
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    render(
      <ul>
        <MilestoneRow milestone={MILESTONE} run={RUN} />
      </ul>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Stop run" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Run already finished");
    expect(screen.getByText(/No T3 events/u)).toBeInTheDocument();
    warning.mockRestore();
  });
});
