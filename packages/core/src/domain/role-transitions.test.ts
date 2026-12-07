import { describe, expect, it } from "vitest";
import { applyRoleAutonomyGates } from "./approval-gates";
import { ROLE_ROUTER_ACTOR, decideRoleTransition, type TransitionTarget } from "./role-transitions";
import type { TaskHandoff } from "./task-handoff";

const DEV: TransitionTarget = { roleId: "dev", slug: "dev", autonomy: "supervised" };
const OPS: TransitionTarget = { roleId: "ops", slug: "ops", autonomy: "supervised" };

function hop(sourceRoleId: string, nextRoleId: string, confirmedBy = ROLE_ROUTER_ACTOR): TaskHandoff {
  return {
    id: `${sourceRoleId}-${nextRoleId}`,
    taskId: "task",
    runId: "run",
    sourceRoleId,
    nextRoleId,
    createdAt: "2026-12-07T00:00:00.000Z",
    confirmedAt: "2026-12-07T00:00:00.000Z",
    confirmedBy,
    packet: {
      status: "done",
      summary: "s",
      artifacts: { branch: null, pr: null, files: [] },
      open_questions: [],
      suggested_next_role: nextRoleId,
      context_for_next: "c",
      learnings: [],
    },
  };
}

const base = { suggestedSlug: "dev", targets: [DEV, OPS], sourceRoleId: "rev", maxHops: 10, history: [] };

describe("decideRoleTransition (#BIT-238)", () => {
  it("does nothing without a suggestion and escalates when no target is allowed", () => {
    expect(decideRoleTransition({ ...base, suggestedSlug: null }).kind).toBe("none");
    expect(decideRoleTransition({ ...base, targets: [] }).kind).toBe("escalate");
  });

  it("allows one round trip and stops the second", () => {
    const once = [hop("dev", "rev"), hop("rev", "dev"), hop("dev", "rev")];
    expect(
      decideRoleTransition({ ...base, history: once.slice(0, 2), sourceRoleId: "dev", suggestedSlug: "ops" }).kind,
    ).toBe("proceed");
    expect(decideRoleTransition({ ...base, history: once.slice(0, 1) }).kind).toBe("proceed");
    expect(decideRoleTransition({ ...base, history: once }).kind).toBe("escalate");
  });

  it("restarts loop detection after a person's confirmation", () => {
    const history = [hop("dev", "rev"), hop("rev", "dev"), hop("dev", "rev", "a-person")];
    expect(decideRoleTransition({ ...base, history }).kind).toBe("proceed");
  });

  it("ignores unconfirmed handoffs when counting hops", () => {
    const unconfirmed = { ...hop("pm", "rev"), confirmedAt: null, confirmedBy: null };
    expect(decideRoleTransition({ ...base, maxHops: 1, history: [unconfirmed] }).kind).toBe("proceed");
    expect(decideRoleTransition({ ...base, maxHops: 1, history: [hop("pm", "rev")] }).kind).toBe("escalate");
  });
});

describe("applyRoleAutonomyGates (#BIT-238)", () => {
  it("forces the deploy gate unless the role is autonomous, keeping configured gates", () => {
    expect(applyRoleAutonomyGates("supervised", ["delete_files"])).toEqual(["delete_files", "deploy"]);
    expect(applyRoleAutonomyGates("manual", [])).toEqual(["deploy"]);
    expect(applyRoleAutonomyGates("autonomous", ["delete_files"])).toEqual(["delete_files"]);
  });
});
