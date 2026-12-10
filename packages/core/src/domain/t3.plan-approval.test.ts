import { describe, expect, it } from "vitest";
import { buildT3LaunchPrompt } from "./t3";
import type { Task } from "./types";

const sampleTask: Task = {
  id: "0196ed60-0000-7000-8000-000000000001",
  projectId: "0196ed60-0000-7000-8000-000000000002",
  title: "Ship plan-continue wording",
  description: "Agents should not pause for plan approval after start.",
  status: "in_progress",
  isPublic: false,
  createdAt: "2026-12-08T10:00:00.000Z",
  updatedAt: "2026-12-08T10:00:00.000Z",
};

const PLAN_CONTINUE = "write the checklist, then continue";
const NO_PLAN_PAUSE = "do not pause or set `needsHuman` just to get the plan approved";
const KEEP_REAL_GATES =
  "Still ask for approval gates (via `request_approval`), work outside the task's scope, destructive actions, or a real product decision";

function expectPlanContinueWording(prompt: string): void {
  expect(prompt).toContain(PLAN_CONTINUE);
  expect(prompt).toContain(NO_PLAN_PAUSE);
  expect(prompt).toContain(KEEP_REAL_GATES);
  expect(prompt).toContain("This approved task is already started, so its plan is approved too");
}

describe("plan approval after start (#BIT-397)", () => {
  it("tells a normal run to write the checklist then continue", () => {
    const built = buildT3LaunchPrompt({ task: sampleTask, taskCode: "BIT-397" });
    expectPlanContinueWording(built.prompt);
    expect(built.prompt).not.toContain("## Umbrella Task");
    expect(built.prompt).toContain('start_ready_children({ parentTaskId: "BIT-397" })');
  });

  it("tells a child run the same plan-continue rule alongside the umbrella section", () => {
    const built = buildT3LaunchPrompt({
      task: sampleTask,
      taskCode: "BIT-397",
      parentTaskCode: "BIT-391",
      childBranch: "bitig/BIT-397",
      declaredTouches: ["packages/core/src/domain/t3/**"],
    });
    expectPlanContinueWording(built.prompt);
    expect(built.prompt).toContain("## Umbrella Task");
    expect(built.prompt).toContain("umbrella task BIT-391");
  });

  it("tells an umbrella run the plan-continue rule while keeping child-batch standing instructions", () => {
    const built = buildT3LaunchPrompt({
      task: { ...sampleTask, title: "Umbrella: reliable T3 setup" },
      taskCode: "BIT-391",
    });
    expectPlanContinueWording(built.prompt);
    expect(built.prompt).toContain('start_ready_children({ parentTaskId: "BIT-391" })');
    expect(built.prompt).toContain("end your turn without polling");
    expect(built.prompt).not.toContain("## Approval Gates");
  });

  it("still embeds approval gates when configured", () => {
    const built = buildT3LaunchPrompt({
      task: sampleTask,
      taskCode: "BIT-397",
      approvalGates: ["delete_files", "change_plan"],
    });
    expectPlanContinueWording(built.prompt);
    expect(built.prompt).toContain("## Approval Gates");
    expect(built.prompt).toContain("`delete_files`");
    expect(built.prompt).toContain("`change_plan`");
    expect(built.prompt).toContain('request_approval({ task: "BIT-397", gate, action, reason })');
  });
});
