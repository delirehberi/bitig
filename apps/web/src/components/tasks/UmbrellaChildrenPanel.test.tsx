import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import * as t3Service from "../../services/t3";
import { UmbrellaChildrenPanel } from "./UmbrellaChildrenPanel";
import { CHILD_190, CHILD_191, TIMESTAMP, UMBRELLA, makeChildrenStatus, makeTask } from "./UmbrellaChildrenPanel.fixtures";

describe("UmbrellaChildrenPanel & umbrella progress UI (#BIT-191)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/tasks");
    vi.restoreAllMocks();
  });
  it("renders child state, tier & model, branch, diff stat, merged status, and waiting skip reasons (dependency, path overlap, cap, serial path)", async () => {
    const childOverlap = makeTask(194, { title: "Overlapping child" });
    const childCap = makeTask(195, { title: "Cap-limited child" });
    const childSerial = makeTask(196, { title: "Migration child" });

    const base = makeChildrenStatus();
    vi.spyOn(t3Service, "fetchUmbrellaChildren").mockResolvedValue({
      ...base,
      children: [
        ...base.children,
        {
          taskId: childOverlap.id,
          code: "BIT-194",
          title: childOverlap.title,
          taskStatus: "todo",
          isRunning: false,
          merged: false,
          waitingReason: {
            reason: "overlaps_running",
            detail: 'Task BIT-194 path "apps/worker/**" overlaps running task BIT-190 path "apps/worker/**"',
            blockingTaskCode: "BIT-190",
            overlappingPath: "apps/worker/**",
          },
          inReadyBatch: false,
        },
        {
          taskId: childCap.id,
          code: "BIT-195",
          title: childCap.title,
          taskStatus: "todo",
          isRunning: false,
          merged: false,
          waitingReason: {
            reason: "cap_reached",
            detail: "Parallel cap (3) reached",
          },
          inReadyBatch: false,
        },
        {
          taskId: childSerial.id,
          code: "BIT-196",
          title: childSerial.title,
          taskStatus: "todo",
          isRunning: false,
          merged: false,
          waitingReason: {
            reason: "touches_serial_path",
            detail: 'Task BIT-196 touches serial path "packages/storage-d1/migrations/**" and cannot run alongside other tasks',
            overlappingPath: "packages/storage-d1/migrations/**",
          },
          inReadyBatch: false,
        },
      ],
    });

    render(<UmbrellaChildrenPanel task={UMBRELLA} />);

    const panel = await screen.findByTestId("umbrella-children-panel");
    expect(within(panel).getByTestId("umbrella-progress-badge")).toHaveTextContent(
      "2 of 5 running, 1 merged",
    );

    // Child 189: Done, Standard, claude-opus-4-7 · medium, branch bitig/BIT-189, diffStat 4f +120 −18, Merged · 2222222
    const row189 = within(panel).getByTestId("umbrella-child-row-BIT-189");
    expect(within(row189).getByText("Done")).toBeInTheDocument();
    expect(within(row189).getByText("Standard")).toBeInTheDocument();
    expect(within(row189).getByText("claude-opus-4-7 \u00b7 medium")).toBeInTheDocument();
    expect(within(row189).getByText("bitig/BIT-189")).toBeInTheDocument();
    expect(within(row189).getByText("1111111")).toBeInTheDocument();
    expect(within(row189).getByText("4f")).toBeInTheDocument();
    expect(within(row189).getByText("+120")).toBeInTheDocument();
    expect(within(row189).getByText("\u221218")).toBeInTheDocument();
    expect(within(row189).getByText("Merged \u00b7 2222222")).toBeInTheDocument();

    // Child 190: Running, Strong, Not merged, Stop button
    const row190 = within(panel).getByTestId("umbrella-child-row-BIT-190");
    expect(within(row190).getByText("Running")).toBeInTheDocument();
    expect(within(row190).getByText("Strong")).toBeInTheDocument();
    expect(within(row190).getByText("Not merged")).toBeInTheDocument();
    expect(within(row190).getByRole("button", { name: "Stop BIT-190" })).toBeInTheDocument();

    // Waiting reasons: Dependency, Path overlap, Cap reached, Serial path
    const row193 = within(panel).getByTestId("umbrella-child-row-BIT-193");
    expect(within(row193).getByText("Waiting")).toBeInTheDocument();
    expect(within(row193).getByText("Dependency")).toBeInTheDocument();
    expect(within(row193).getByText(/blocked by unfinished dependencies: BIT-191/)).toBeInTheDocument();

    const row194 = within(panel).getByTestId("umbrella-child-row-BIT-194");
    expect(within(row194).getByText("Path overlap")).toBeInTheDocument();

    const row195 = within(panel).getByTestId("umbrella-child-row-BIT-195");
    expect(within(row195).getByText("Cap reached")).toBeInTheDocument();

    const row196 = within(panel).getByTestId("umbrella-child-row-BIT-196");
    expect(within(row196).getByText("Serial path")).toBeInTheDocument();
  });

  it("shows the ready batch for confirmation before calling startUmbrellaReadyChildren, and supports stopping one child or all", async () => {
    const user = userEvent.setup();
    const fetchSpy = vi
      .spyOn(t3Service, "fetchUmbrellaChildren")
      .mockResolvedValue(makeChildrenStatus());
    const startBatchSpy = vi
      .spyOn(t3Service, "startUmbrellaReadyChildren")
      .mockResolvedValue({ started: [], skipped: [] });
    const stopOneSpy = vi
      .spyOn(t3Service, "stopTaskT3Run")
      .mockResolvedValue({ run: null, pendingQuestions: [] });
    const stopAllSpy = vi
      .spyOn(t3Service, "stopAllUmbrellaChildren")
      .mockResolvedValue({ stoppedTaskIds: [CHILD_190.id, CHILD_191.id] });

    render(<UmbrellaChildrenPanel task={UMBRELLA} />);
    await screen.findByTestId("umbrella-children-panel");

    // Clicking "Run ready children" previews the batch first without starting it
    await user.click(screen.getByRole("button", { name: /Run ready children/i }));
    const confirmBox = screen.getByTestId("umbrella-batch-confirm");
    expect(within(confirmBox).getByText(/Start 1 ready child/i)).toBeInTheDocument();
    expect(within(confirmBox).getByText("BIT-192")).toBeInTheDocument();
    expect(within(confirmBox).getByText("Cheap")).toBeInTheDocument();
    expect(within(confirmBox).getByText("gpt-5.4-mini \u00b7 low")).toBeInTheDocument();
    expect(within(confirmBox).getByText("apps/web/src/components/tasks/**")).toBeInTheDocument();
    expect(startBatchSpy).not.toHaveBeenCalled();

    // Cancel hides the confirmation box without launching
    await user.click(within(confirmBox).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("umbrella-batch-confirm")).not.toBeInTheDocument();
    expect(startBatchSpy).not.toHaveBeenCalled();

    // Re-open and confirm launch
    await user.click(screen.getByRole("button", { name: /Run ready children/i }));
    await user.click(
      within(screen.getByTestId("umbrella-batch-confirm")).getByRole("button", {
        name: "Start 1 child",
      }),
    );
    expect(startBatchSpy).toHaveBeenCalledWith(UMBRELLA.id);
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    // Stop a single child
    await user.click(screen.getByRole("button", { name: "Stop BIT-190" }));
    expect(stopOneSpy).toHaveBeenCalledWith(CHILD_190.id);

    // Stop all running children
    await user.click(screen.getByRole("button", { name: "Stop all" }));
    expect(stopAllSpy).toHaveBeenCalledWith(UMBRELLA.id);
  });

  it("blocks confirmation start when the umbrella worktree is not launch-ready", async () => {
    const user = userEvent.setup();
    vi.spyOn(t3Service, "fetchUmbrellaChildren").mockResolvedValue(
      makeChildrenStatus({
        launchReadiness: {
          ready: false,
          reason: "Umbrella task BIT-183 has uncommitted changes in its worktree; commit or stash first.",
        },
      }),
    );

    render(<UmbrellaChildrenPanel task={UMBRELLA} />);
    await screen.findByTestId("umbrella-children-panel");

    await user.click(screen.getByRole("button", { name: /Run ready children/i }));
    const confirmBox = screen.getByTestId("umbrella-batch-confirm");
    expect(within(confirmBox).getByRole("alert")).toHaveTextContent(/uncommitted changes/i);
    expect(within(confirmBox).getByRole("button", { name: "Start 1 child" })).toBeDisabled();
  });

  it("updates child rows and umbrella progress live on agent_run_child.updated realtime events", async () => {
    vi.spyOn(t3Service, "fetchUmbrellaChildren")
      .mockResolvedValueOnce(makeChildrenStatus())
      .mockRejectedValue(new Error("offline"));

    render(<UmbrellaChildrenPanel task={UMBRELLA} />);
    const panel = await screen.findByTestId("umbrella-children-panel");
    expect(within(panel).getByTestId("umbrella-progress-badge")).toHaveTextContent(
      "2 of 5 running, 1 merged",
    );

    act(() => {
      dispatchRealtimeEvent({
        type: "agent_run_child.updated",
        child: {
          parentTaskId: UMBRELLA.id,
          childTaskId: CHILD_190.id,
          state: "done",
          branch: "bitig/BIT-190",
          headSha: "4444444444444444444444444444444444444444",
          mergedAt: TIMESTAMP,
          mergedSha: "9999999999999999999999999999999999999999",
          startedAt: TIMESTAMP,
          finishedAt: TIMESTAMP,
        },
      });
    });

    await waitFor(() => {
      expect(within(panel).getByTestId("umbrella-progress-badge")).toHaveTextContent(
        "1 of 5 running, 2 merged",
      );
    });
    const row190 = within(panel).getByTestId("umbrella-child-row-BIT-190");
    expect(within(row190).getByText("Done")).toBeInTheDocument();
    expect(within(row190).getByText("Merged \u00b7 9999999")).toBeInTheDocument();
  });
});
