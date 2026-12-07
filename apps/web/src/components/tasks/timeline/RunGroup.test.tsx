import { InMemoryStorage, type AgentRun, type RunMilestone, type RunMilestoneDetail, type Task } from "@bitig/core";
import { act, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "../../../hooks/useRealtime";
import { useRunMilestones } from "../../../hooks/useRunMilestones";
import * as milestoneService from "../../../services/run-milestones";
import { buildTimelineItems } from "./items";
import { TimelineList } from "./TimelineList";

const RUN_ID = "01940000-0000-7000-8000-000000000099";
const START = Date.parse("2026-12-03T10:00:00.000Z");
const MINUTE_MS = 60_000;
const at = (minutes: number) => new Date(START + minutes * MINUTE_MS).toISOString();

function milestone(minute: number, detail: RunMilestoneDetail, taskId: string): RunMilestone {
  return {
    id: `01940000-0000-7000-8000-0000000001${String(minute).padStart(2, "0")}`,
    taskId,
    runId: RUN_ID,
    runStartedAt: at(0),
    runModel: "claude-sonnet",
    createdAt: at(minute),
    updatedAt: at(minute),
    detail,
  };
}

describe("run group in the timeline (BIT-285)", () => {
  let task: Task;
  let run: AgentRun;
  let milestones: RunMilestone[];

  beforeEach(async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig" });
    const saved = await storage.saveTask({ projectId: project.id, title: "Run" });
    task = { ...saved, activity: [{ action: "updated", actor: "claude", timestamp: at(2) }] };
    run = {
      id: RUN_ID,
      taskId: task.id,
      t3ProjectId: "p",
      threadId: "t",
      state: "finished",
      startedAt: at(0),
      updatedAt: at(9),
    };
    milestones = [
      milestone(1, { kind: "plan_set", steps: ["Read", "Write"] }, task.id),
      milestone(3, { kind: "step_done", index: 1, total: 2, text: "Read" }, task.id),
      milestone(5, { kind: "checks_result", command: "make check", status: "passed", summary: "640 passed" }, task.id),
      milestone(9, { kind: "run_summary", state: "finished", elapsedMs: 9 * MINUTE_MS }, task.id),
    ];
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const build = (list: readonly RunMilestone[], current: AgentRun) =>
    buildTimelineItems({
      task,
      comments: [],
      checkpoints: [
        {
          id: "01940000-0000-7000-8000-000000000200",
          taskId: task.id,
          stepIndex: 0,
          status: "IN_PROGRESS",
          createdAt: at(4),
          stateSnapshot: { summary: "mid", modifiedArtifacts: [], decisionsMade: [], nextStepInstructions: "x" },
        },
      ],
      run: current,
      agentName: "Claude",
      needsHumanClearedAt: null,
      milestones: list,
      now: new Date(at(30)),
    });

  it("replaces the run's start, end, raw checkpoints and empty updates with one group", () => {
    const items = build(milestones, run);
    expect(items.map((item) => item.kind)).toEqual(["run"]);
  });

  it("keeps the plain run lines for a run without milestones", () => {
    expect(build([], run).map((item) => (item.kind === "event" ? item.eventType : item.kind))).toEqual([
      "run_ended",
      "checkpoint",
      "activity",
      "run_started",
    ]);
  });

  it("shows model and duration in a collapsible header with expandable one-line rows", async () => {
    const user = userEvent.setup();
    render(<TimelineList items={build(milestones, run)} task={task} agentName="Claude" isWaitingForHuman={false} />);
    const group = screen.getByTestId("run-group");
    const header = within(group).getByRole("button", { name: /Run · claude-sonnet · 9m 00s/ });
    expect(
      within(group)
        .getAllByTestId("run-milestone")
        .map((row) => row.dataset.kind),
    ).toEqual(["run_summary", "checks_result", "step_done", "plan_set"]);
    await user.click(header);
    expect(within(group).queryAllByTestId("run-milestone")).toHaveLength(0);
  });

  it("marks a run that is still going as in progress", () => {
    render(
      <TimelineList
        items={build(milestones.slice(0, 2), { ...run, state: "working" })}
        task={task}
        agentName="Claude"
        isWaitingForHuman={false}
      />,
    );
    expect(screen.getByRole("button", { name: /Run · claude-sonnet · 30m 00s · in progress/ })).toBeTruthy();
  });

  it("loads a task's milestones and adds live ones", async () => {
    vi.spyOn(milestoneService, "fetchRunMilestones").mockResolvedValue(milestones.slice(0, 1));
    const { result } = renderHook(() => useRunMilestones(task.id, true));
    await waitFor(() => {
      expect(result.current.milestones).toHaveLength(1);
    });
    const next = milestones[1];
    if (!next) throw new Error("missing milestone");
    act(() => {
      dispatchRealtimeEvent({ type: "run_milestone.saved", milestone: next });
      dispatchRealtimeEvent({ type: "run_milestone.saved", milestone: { ...next, taskId: RUN_ID } });
    });
    expect(result.current.milestones.map((item) => item.detail.kind)).toEqual(["plan_set", "step_done"]);
  });

  it("renders a run-header notification toggle that changes level without collapsing the run group and never hides timeline milestones (BIT-290)", async () => {
    const user = userEvent.setup();
    const onNotificationLevelChange = vi.fn().mockResolvedValue(undefined);
    const silentTask: Task = { ...task, runNotificationLevel: "silent" };

    render(
      <TimelineList
        items={build(milestones, run)}
        task={silentTask}
        agentName="Claude"
        isWaitingForHuman={false}
        run={run}
        projectNotificationLevel="blocked_only"
        onNotificationLevelChange={onNotificationLevelChange}
      />,
    );

    const group = screen.getByTestId("run-group");
    // Timeline still records and displays all milestones even when notifications are silent.
    expect(within(group).getAllByTestId("run-milestone")).toHaveLength(4);

    const toggle = within(group).getByRole("combobox", { name: "Run notifications" });
    expect(toggle).toHaveValue("silent");

    await user.selectOptions(toggle, "milestones");
    expect(onNotificationLevelChange).toHaveBeenCalledWith("milestones");
    // Changing the toggle must not collapse the run group.
    expect(within(group).getAllByTestId("run-milestone")).toHaveLength(4);
  });

  it("renders the run-header toggle on the run_started row when a run has no milestones yet (BIT-290)", async () => {
    const user = userEvent.setup();
    const onNotificationLevelChange = vi.fn().mockResolvedValue(undefined);

    render(
      <TimelineList
        items={build([], { ...run, state: "working" })}
        task={task}
        agentName="Claude"
        isWaitingForHuman={false}
        run={{ ...run, state: "working" }}
        projectNotificationLevel="blocked_only"
        onNotificationLevelChange={onNotificationLevelChange}
      />,
    );

    const toggle = screen.getByRole("combobox", { name: "Run notifications" });
    expect(toggle).toHaveValue("");
    await user.selectOptions(toggle, "silent");
    expect(onNotificationLevelChange).toHaveBeenCalledWith("silent");
  });
});
