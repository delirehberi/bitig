import type { AgentRun, RunMilestone } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendRunControl } from "../../../services/run-controls";
import { MilestoneRow } from "./MilestoneRow";

vi.mock("../../../services/run-controls", () => ({
  sendRunControl: vi.fn(),
}));

const TASK_ID = "01940000-0000-7000-8000-0000000000a1";
const RUN_ID = "01940000-0000-7000-8000-0000000000a2";
const APPROVAL = { id: "01940000-0000-7000-8000-0000000000a3", action: "Delete useStickToBottom.ts", reason: "Unused" };
const AT = "2026-11-01T00:00:00.000Z";

const RUN: AgentRun = {
  id: RUN_ID,
  taskId: TASK_ID,
  t3ProjectId: "t3-proj",
  threadId: "thread-1",
  state: "finished",
  awaitingApproval: APPROVAL,
  startedAt: AT,
  updatedAt: AT,
};

function milestone(decided: boolean): RunMilestone {
  return {
    id: "01940000-0000-7000-8000-0000000000a4",
    taskId: TASK_ID,
    runId: RUN_ID,
    runStartedAt: AT,
    createdAt: AT,
    updatedAt: AT,
    detail: {
      kind: "blocked",
      reason: "Approval needed",
      approval: decided ? { ...APPROVAL, decision: { outcome: "approved", actor: "Emre" } } : APPROVAL,
    },
  };
}

describe("approval milestone (BIT-288)", () => {
  beforeEach(() => {
    vi.mocked(sendRunControl).mockReset();
    vi.mocked(sendRunControl).mockResolvedValue(undefined);
  });

  it("answers the approval the run waits on from the milestone", async () => {
    const user = userEvent.setup();
    render(
      <ul>
        <MilestoneRow milestone={milestone(false)} run={RUN} />
      </ul>,
    );
    await user.click(screen.getByRole("button", { name: "Reject" }));
    expect(sendRunControl).toHaveBeenCalledWith(
      TASK_ID,
      { action: "reject", approvalId: APPROVAL.id, runId: RUN_ID, requestId: expect.any(String) as string },
      expect.any(AbortSignal),
    );
  });

  it("offers no answer once the approval is answered or the run waits on another", () => {
    const { rerender } = render(
      <ul>
        <MilestoneRow milestone={milestone(true)} run={RUN} />
      </ul>,
    );
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
    expect(screen.getByText(/Approved by Emre/u)).toBeInTheDocument();
    const waitingOnAnother: AgentRun = {
      ...RUN,
      awaitingApproval: { ...APPROVAL, id: "01940000-0000-7000-8000-0000000000a5" },
    };
    rerender(
      <ul>
        <MilestoneRow milestone={milestone(false)} run={waitingOnAnother} />
      </ul>,
    );
    expect(screen.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});
