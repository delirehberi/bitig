import type { RunMilestoneDetail, RunNotificationLevel, Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { notifyMilestone, notifyRun, notifyTask } from "../test/notification-fixtures";
import { NotificationTracker, type TriggerLabels } from "./notification-triggers";

const LABELS: TriggerLabels = {
  forTask: (task: Task) => ({ ref: `ALP-${String(task.number)}`, title: task.title }),
  forTaskId: (taskId) => (taskId === notifyTask(1).id ? { ref: "ALP-1", title: "Task 1" } : undefined),
};

function labelsWithLevel(level: RunNotificationLevel): TriggerLabels {
  return {
    ...LABELS,
    levelForTask: () => level,
  };
}

describe("NotificationTracker per-task notification levels (#BIT-290)", () => {
  const REQ_ID = "01940000-0000-7000-8000-000000000777";
  const APPROVAL_ID = "01940000-0000-7000-8000-000000000888";
  const CHECKPOINT_ID = "01940000-0000-7000-8000-000000000999";

  const ALL_MILESTONES: readonly { readonly label: string; readonly detail: RunMilestoneDetail }[] = [
    { label: "plan_set", detail: { kind: "plan_set", steps: ["Design", "Build"] } },
    { label: "plan_changed", detail: { kind: "plan_changed", steps: ["Design", "Build", "Verify"] } },
    { label: "step_done", detail: { kind: "step_done", index: 1, total: 3, text: "Design" } },
    {
      label: "checks_passed",
      detail: { kind: "checks_result", command: "make test", status: "passed", summary: "10 passed" },
    },
    {
      label: "checks_failed",
      detail: { kind: "checks_result", command: "make lint", status: "failed", summary: "1 error" },
    },
    {
      label: "checkpoint",
      detail: {
        kind: "checkpoint",
        checkpointId: CHECKPOINT_ID,
        stepIndex: 1,
        status: "IN_PROGRESS",
        summary: "Halfway",
      },
    },
    { label: "steered", detail: { kind: "steered", requestId: REQ_ID, actor: "Emre", text: "Keep it small" } },
    { label: "pause_requested", detail: { kind: "pause_requested", requestId: REQ_ID, actor: "Emre" } },
    { label: "resumed", detail: { kind: "resumed", requestId: REQ_ID, actor: "Emre" } },
    { label: "stopped_control", detail: { kind: "stopped", requestId: REQ_ID, actor: "Emre" } },
    { label: "blocked_plain", detail: { kind: "blocked", reason: "Need credentials" } },
    {
      label: "blocked_approval_pending",
      detail: {
        kind: "blocked",
        reason: "Approve deploy",
        approval: { id: APPROVAL_ID, action: "deploy", reason: "Deploy prod", gate: "run_commands" },
      },
    },
    {
      label: "blocked_approval_decided",
      detail: {
        kind: "blocked",
        reason: "Approve deploy",
        approval: {
          id: APPROVAL_ID,
          action: "deploy",
          reason: "Deploy prod",
          gate: "run_commands",
          decision: {
            outcome: "approved",
            actor: "Emre",
          },
        },
      },
    },
    { label: "question", detail: { kind: "question", question: "Keep legacy path?" } },
    { label: "stuck", detail: { kind: "stuck", reason: "idle", summary: "No output for 10m", lines: [] } },
    { label: "run_summary_finished", detail: { kind: "run_summary", state: "finished", elapsedMs: 1000 } },
    { label: "run_summary_stopped", detail: { kind: "run_summary", state: "stopped", elapsedMs: 1000 } },
    { label: "run_summary_failed", detail: { kind: "run_summary", state: "failed", elapsedMs: 1000 } },
  ];

  function collectEmittedMilestones(level: RunNotificationLevel): string[] {
    const tracker = new NotificationTracker();
    const task = notifyTask(1);
    const emitted: string[] = [];
    ALL_MILESTONES.forEach(({ label, detail }, index) => {
      // Give each run_summary its own runId so all three end states are tested independently.
      const runIdOverride =
        detail.kind === "run_summary"
          ? { runId: `01940000-0000-7000-8000-${String(8000 + index).padStart(12, "0")}` }
          : {};
      const intents = tracker.handleEvent(
        { type: "run_milestone.saved", milestone: notifyMilestone(task, detail, index + 1, runIdOverride) },
        labelsWithLevel(level),
      );
      if (intents.length > 0) emitted.push(label);
    });
    return emitted;
  }

  it("silent sends no milestone, run state, batch, or task notifications and does not replay later", () => {
    expect(collectEmittedMilestones("silent")).toEqual([]);

    const tracker = new NotificationTracker();
    const task = notifyTask(1, { runNotificationLevel: "silent" });
    tracker.observeTasks([task]);
    const silentLabels = labelsWithLevel("silent");

    const doneTask = { ...task, status: "done" as const, needsHuman: "Help" };
    expect(tracker.handleEvent({ type: "task.updated", task: doneTask }, silentLabels)).toEqual([]);
    expect(tracker.handleEvent({ type: "agent_run.updated", run: notifyRun(task, "failed") }, silentLabels)).toEqual(
      [],
    );
    expect(
      tracker.handleEvent({ type: "agent_run.updated", run: notifyRun(task, "waiting_for_approval") }, silentLabels),
    ).toEqual([]);

    // Switching to milestones later does not replay already-observed events.
    const milestonesLabels = labelsWithLevel("milestones");
    expect(tracker.handleEvent({ type: "task.updated", task: doneTask }, milestonesLabels)).toEqual([]);
    expect(
      tracker.handleEvent(
        { type: "agent_run.updated", run: notifyRun(task, "waiting_for_approval") },
        milestonesLabels,
      ),
    ).toEqual([]);
  });

  it("blocked_only sends exactly blocked, question, stuck, and failed events", () => {
    expect(collectEmittedMilestones("blocked_only")).toEqual([
      "blocked_plain",
      "blocked_approval_pending",
      "question",
      "stuck",
      "run_summary_failed",
    ]);

    const tracker = new NotificationTracker();
    const task = notifyTask(1);
    const blockedOnly = labelsWithLevel("blocked_only");
    expect(tracker.handleEvent({ type: "agent_run.updated", run: notifyRun(task, "finished") }, blockedOnly)).toEqual(
      [],
    );
    expect(tracker.handleEvent({ type: "agent_run.updated", run: notifyRun(task, "stopped") }, blockedOnly)).toEqual(
      [],
    );
    expect(
      tracker.handleEvent({ type: "agent_run.updated", run: notifyRun(task, "waiting_for_approval") }, blockedOnly),
    ).toHaveLength(1);
    expect(
      tracker.handleEvent({ type: "agent_run.updated", run: notifyRun(task, "failed") }, blockedOnly),
    ).toHaveLength(1);

    // Child batch finished is also suppressed under blocked_only.
    const child = notifyTask(2);
    const startedAt = "2026-03-10T10:00:00.000Z";
    tracker.observeRunChildren([{ parentTaskId: task.id, childTaskId: child.id, state: "running", startedAt }]);
    expect(
      tracker.handleEvent(
        {
          type: "agent_run_child.updated",
          child: { parentTaskId: task.id, childTaskId: child.id, state: "done", startedAt },
        },
        blockedOnly,
      ),
    ).toEqual([]);
  });

  it("milestones sends every milestone event and deduplicates run_summary with agent_run.updated", () => {
    expect(collectEmittedMilestones("milestones")).toEqual(ALL_MILESTONES.map((entry) => entry.label));

    const tracker = new NotificationTracker();
    const task = notifyTask(1);
    const milestonesLabels = labelsWithLevel("milestones");

    // Repeated delivery of the same milestone does not notify twice.
    const step = notifyMilestone(task, { kind: "step_done", index: 1, total: 2, text: "Wire API" }, 1);
    expect(tracker.handleEvent({ type: "run_milestone.saved", milestone: step }, milestonesLabels)).toHaveLength(1);
    expect(tracker.handleEvent({ type: "run_milestone.saved", milestone: step }, milestonesLabels)).toEqual([]);

    // agent_run.updated (failed) followed by run_milestone.saved (run_summary failed) notifies once.
    expect(
      tracker.handleEvent({ type: "agent_run.updated", run: notifyRun(task, "failed") }, milestonesLabels),
    ).toHaveLength(1);
    expect(
      tracker.handleEvent(
        {
          type: "run_milestone.saved",
          milestone: notifyMilestone(task, { kind: "run_summary", state: "failed", elapsedMs: 500 }, 2),
        },
        milestonesLabels,
      ),
    ).toEqual([]);
  });
});
