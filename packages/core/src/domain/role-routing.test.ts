import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ROLE_ROUTING_SETTINGS,
  RoleRoutingSettingsSchema,
  decideTaskRole,
  matchRoleRoutingRule,
  type ModelRoleOutcome,
  type RoleCard,
  type RoleRoutingSettings,
  type RoleRoutingTask,
} from "./role-routing";

const ROLES: RoleCard[] = [
  { slug: "project-manager", name: "Project Manager", description: "Plans work.", capabilities: ["planning"] },
  {
    slug: "junior-web-developer",
    name: "Junior Web Developer",
    description: "Edits code.",
    capabilities: ["code-edit"],
  },
];

const TASK: RoleRoutingTask = { projectId: "BIT", labels: ["Frontend"] };

function settings(overrides: Partial<RoleRoutingSettings>): RoleRoutingSettings {
  return { ...DEFAULT_ROLE_ROUTING_SETTINGS, ...overrides };
}

function modelAnswers(outcome: ModelRoleOutcome) {
  return vi.fn<(roles: readonly RoleCard[]) => Promise<ModelRoleOutcome>>(() => Promise.resolve(outcome));
}

describe("RoleRoutingSettingsSchema", () => {
  it("rejects a rule with neither label nor project", () => {
    const result = RoleRoutingSettingsSchema.safeParse({
      rules: [{ roleSlug: "junior-web-developer" }],
      confidenceThreshold: 0.5,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a threshold above 1", () => {
    expect(RoleRoutingSettingsSchema.safeParse({ rules: [], confidenceThreshold: 1.2 }).success).toBe(false);
  });
});

describe("matchRoleRoutingRule", () => {
  it("matches labels case-insensitively and requires every condition of the rule", () => {
    const rules = [{ label: "frontend", projectId: "OTHER", roleSlug: "junior-web-developer" }];
    expect(matchRoleRoutingRule(TASK, rules, ROLES)).toBeUndefined();
    expect(matchRoleRoutingRule(TASK, [{ label: "frontend", roleSlug: "junior-web-developer" }], ROLES)?.position).toBe(
      0,
    );
  });

  it("skips a rule that names a role missing from the role cards", () => {
    const rules = [
      { label: "frontend", roleSlug: "retired-role" },
      { label: "frontend", roleSlug: "junior-web-developer" },
    ];
    expect(matchRoleRoutingRule(TASK, rules, ROLES)?.rule.roleSlug).toBe("junior-web-developer");
  });
});

describe("decideTaskRole", () => {
  it("uses the first matching rule without asking the model", async () => {
    const askModel = modelAnswers({ ok: false, reason: "unused" });
    const decision = await decideTaskRole({
      task: TASK,
      settings: settings({ rules: [{ label: "Frontend", roleSlug: "junior-web-developer" }] }),
      roles: ROLES,
      askModel,
    });
    expect(decision).toEqual({
      source: "rule",
      roleSlug: "junior-web-developer",
      reason: 'Matched rule 1 (label "Frontend").',
    });
    expect(askModel).not.toHaveBeenCalled();
  });

  it("accepts a model answer that reaches the threshold", async () => {
    const decision = await decideTaskRole({
      task: TASK,
      settings: settings({ confidenceThreshold: 0.6 }),
      roles: ROLES,
      askModel: modelAnswers({
        ok: true,
        answer: { role: "junior-web-developer", confidence: 0.6, reason: "Small UI fix." },
      }),
    });
    expect(decision).toEqual({
      source: "model",
      roleSlug: "junior-web-developer",
      confidence: 0.6,
      reason: "Small UI fix.",
    });
  });

  it("assigns the project manager when model confidence is below the threshold", async () => {
    const decision = await decideTaskRole({
      task: TASK,
      settings: settings({ confidenceThreshold: 0.8 }),
      roles: ROLES,
      askModel: modelAnswers({
        ok: true,
        answer: { role: "junior-web-developer", confidence: 0.4, reason: "Unclear." },
      }),
    });
    expect(decision.source).toBe("fallback");
    expect(decision.roleSlug).toBe("project-manager");
    expect(decision.reason).toContain("below the threshold 0.80");
    expect(decision.reason).toContain("Model reason: Unclear.");
  });

  it("assigns the project manager when the model names a role that is not a card", async () => {
    const decision = await decideTaskRole({
      task: TASK,
      settings: DEFAULT_ROLE_ROUTING_SETTINGS,
      roles: ROLES,
      askModel: modelAnswers({
        ok: true,
        answer: { role: "ghost-role", confidence: 0.99, reason: "Looks right." },
      }),
    });
    expect(decision).toMatchObject({ source: "fallback", roleSlug: "project-manager" });
  });

  it("assigns the project manager when the model fails, and keeps the failure reason", async () => {
    const decision = await decideTaskRole({
      task: TASK,
      settings: DEFAULT_ROLE_ROUTING_SETTINGS,
      roles: ROLES,
      askModel: modelAnswers({ ok: false, reason: "timeout" }),
    });
    expect(decision).toEqual({
      source: "fallback",
      roleSlug: "project-manager",
      reason: "No rule matched and the model did not answer (timeout). Assigned to the project manager.",
    });
  });
});
