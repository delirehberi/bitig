import { describe, expect, it } from "vitest";
import {
  APPROVAL_GATES,
  ApprovalGateSettingsSchema,
  approvalDecisionPrompt,
  approvalNeedsHuman,
  resolveApprovalGates,
} from "./approval-gates";
import { runMilestoneKey } from "./run-milestone";
import { buildT3LaunchPrompt } from "./t3";
import { NEEDS_HUMAN_MAX } from "./constants";
import type { Task } from "./types";

const APPROVAL_ID = "0196ed60-0000-7000-8000-0000000000aa";

const TASK: Task = {
  id: "0196ed60-0000-7000-8000-000000000001",
  projectId: "0196ed60-0000-7000-8000-000000000002",
  title: "Tidy hooks",
  description: "",
  status: "in_progress",
  isPublic: false,
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-01T10:00:00.000Z",
};

describe("approval gates (#BIT-288)", () => {
  it("lets a task turn a project default off and a project-off gate on", () => {
    expect(
      resolveApprovalGates({ delete_files: true, run_commands: true }, { run_commands: false, change_plan: true }),
    ).toEqual(["delete_files", "change_plan"]);
    expect(resolveApprovalGates(undefined, undefined)).toEqual([]);
  });

  it("rejects unknown gates", () => {
    expect(ApprovalGateSettingsSchema.safeParse({ delete_everything: true }).success).toBe(false);
  });

  it("writes the gates into the run prompt only when some are on", () => {
    const withGates = buildT3LaunchPrompt({ task: TASK, taskCode: "BIT-1", approvalGates: ["delete_files"] }).prompt;
    expect(withGates).toContain("## Approval Gates");
    expect(withGates).toContain("`delete_files`");
    expect(withGates).not.toContain("`run_commands`");
    expect(withGates).toContain('request_approval({ task: "BIT-1", gate, action, reason })');
    expect(buildT3LaunchPrompt({ task: TASK, taskCode: "BIT-1" }).prompt).not.toContain("Approval Gates");
    expect(buildT3LaunchPrompt({ task: TASK, taskCode: "BIT-1", approvalGates: [...APPROVAL_GATES] }).prompt).toContain(
      "`add_dependencies`",
    );
  });

  it("keeps the needsHuman text within its limit", () => {
    expect(approvalNeedsHuman({ action: "a".repeat(500), reason: "b".repeat(NEEDS_HUMAN_MAX) })).toHaveLength(
      NEEDS_HUMAN_MAX,
    );
  });

  it("tells the agent to change course on a rejection and passes the note on", () => {
    const prompt = approvalDecisionPrompt(
      { action: "Delete src/useStickToBottom.ts" },
      { outcome: "rejected", actor: "Emre", note: "Keep the hook" },
      "BIT-1",
    );
    expect(prompt).toContain("Do not take this action");
    expect(prompt).toContain("Keep the hook");
    expect(approvalDecisionPrompt({ action: "x" }, { outcome: "approved", actor: "Emre" }, "BIT-1")).toContain(
      "Take exactly this action",
    );
  });

  it("keys each approval on its own, so two waits with the same text stay apart", () => {
    const approval = { id: APPROVAL_ID, action: "Delete a", reason: "Unused" };
    expect(runMilestoneKey({ kind: "blocked", reason: "x", approval })).toBe(`blocked:approval:${APPROVAL_ID}`);
    expect(runMilestoneKey({ kind: "blocked", reason: "x" })).toBe("blocked:x");
  });
});
