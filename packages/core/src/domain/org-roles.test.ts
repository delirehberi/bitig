import { describe, expect, it } from "vitest";
import {
  DEFAULT_ROLE_AUTONOMY,
  applyRoleEdit,
  defaultOrgRoleRecord,
  diffRoleContent,
  ignoreRoleUpdate,
  isRoleUpdateAvailable,
  mergeRoleUpdate,
  resetOrgRole,
  resolveEffectiveRole,
  resolveRoleContent,
  UpdateOrgRoleInputSchema,
  type RoleTemplate,
  type RoleTemplateContent,
} from "./org-roles";
import { ROLE_TEMPLATE_SEEDS } from "./role-template-seeds";

const ORG_ID = "0196ed60-0000-7000-8000-0000000000a1";

const CONTENT_V1: RoleTemplateContent = {
  name: "Code Reviewer",
  description: "Reviews changes",
  systemPrompt: "Review carefully.",
  capabilities: ["code-review"],
  toolAllowlist: ["get_task"],
  defaultRunProfile: "strong",
  handoffTargets: ["junior-web-developer"],
};

function template(version: number, content: Partial<RoleTemplateContent> = {}): RoleTemplate {
  return {
    id: "0196ed60-0000-7000-8000-0000000000b1",
    slug: "code-reviewer",
    version,
    content: { ...CONTENT_V1, ...content },
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

describe("resolveRoleContent", () => {
  it("reads every field from the template when there are no overrides", () => {
    const base = defaultOrgRoleRecord(ORG_ID, template(1));
    expect(resolveRoleContent(CONTENT_V1, base.overrides)).toEqual(CONTENT_V1);
  });

  it("lets an override win over the template field it replaces", () => {
    const record = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, template(1)), template(1), {
      systemPrompt: "Review strictly.",
    });
    const effective = resolveEffectiveRole(template(1), record);
    expect(effective.content.systemPrompt).toBe("Review strictly.");
    expect(effective.content.name).toBe("Code Reviewer");
    expect(effective.overriddenFields).toEqual(["systemPrompt"]);
  });
});

describe("applyRoleEdit", () => {
  it("stores a changed value as an override and marks the role customized", () => {
    const current = template(1);
    const next = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, current), current, { name: "Strict Reviewer" });
    expect(next.overrides.name).toBe("Strict Reviewer");
    expect(next.customized).toBe(true);
    expect(next.forkedFromVersion).toBe(1);
  });

  it("drops an override whose value equals the template, so the field follows upstream again", () => {
    const current = template(1);
    const overridden = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, current), current, { name: "Strict Reviewer" });
    const restored = applyRoleEdit(overridden, current, { name: "Code Reviewer" });
    expect(restored.overrides.name).toBeNull();
  });

  it("clears one override when the patch sends null", () => {
    const current = template(1);
    const overridden = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, current), current, { name: "Strict" });
    expect(applyRoleEdit(overridden, current, { name: null }).overrides.name).toBeNull();
  });

  it("keeps the first fork version on later edits so a pending update stays visible", () => {
    const edited = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, template(1)), template(1), { name: "A" });
    const laterEdit = applyRoleEdit(edited, template(2), { name: "B" });
    expect(laterEdit.forkedFromVersion).toBe(1);
    expect(isRoleUpdateAvailable(2, laterEdit)).toBe(true);
  });

  it("stores autonomy and budget as org-only settings", () => {
    const current = template(1);
    const next = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, current), current, {
      autonomy: "autonomous",
      budgetTokens: 50_000,
    });
    const effective = resolveEffectiveRole(current, next);
    expect(effective.autonomy).toBe("autonomous");
    expect(effective.budgetTokens).toBe(50_000);
    expect(resolveEffectiveRole(current, defaultOrgRoleRecord(ORG_ID, current)).autonomy).toBe(DEFAULT_ROLE_AUTONOMY);
  });
});

describe("update available", () => {
  it("is false for a fork at the current version and true after a bump", () => {
    const record = defaultOrgRoleRecord(ORG_ID, template(1));
    expect(isRoleUpdateAvailable(1, record)).toBe(false);
    expect(isRoleUpdateAvailable(2, record)).toBe(true);
  });

  it("stays hidden for the dismissed version and returns for a newer one", () => {
    const current = template(2);
    const dismissed = ignoreRoleUpdate(defaultOrgRoleRecord(ORG_ID, template(1)), current);
    expect(isRoleUpdateAvailable(2, dismissed)).toBe(false);
    expect(isRoleUpdateAvailable(3, dismissed)).toBe(true);
  });
});

describe("diffRoleContent", () => {
  it("lists only changed fields and marks the ones the org overrides", () => {
    const latest = {
      ...CONTENT_V1,
      systemPrompt: "Review with tests.",
      capabilities: ["code-review", "security-review"],
    };
    const changes = diffRoleContent(CONTENT_V1, latest, {
      name: null,
      description: null,
      systemPrompt: "Mine.",
      capabilities: null,
      toolAllowlist: null,
      defaultRunProfile: null,
      handoffTargets: null,
    });
    expect(changes).toEqual([
      { field: "systemPrompt", from: "Review carefully.", to: "Review with tests.", overridden: true },
      {
        field: "capabilities",
        from: ["code-review"],
        to: ["code-review", "security-review"],
        overridden: false,
      },
    ]);
  });
});

describe("merge, ignore and reset", () => {
  it("merge moves the fork forward and drops overrides that now equal upstream", () => {
    const v1 = template(1);
    const v2 = template(2, { systemPrompt: "Review with tests." });
    const record = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, v1), v1, {
      name: "Strict",
      systemPrompt: "Review with tests.",
    });
    const merged = mergeRoleUpdate(record, v2);
    expect(merged.forkedFromVersion).toBe(2);
    expect(merged.overrides.systemPrompt).toBeNull();
    expect(merged.overrides.name).toBe("Strict");
    expect(isRoleUpdateAvailable(2, merged)).toBe(false);
  });

  it("reset clears overrides and org-only settings and returns to the latest template", () => {
    const v1 = template(1);
    const v2 = template(2, { name: "Reviewer" });
    const record = applyRoleEdit(defaultOrgRoleRecord(ORG_ID, v1), v1, { name: "Strict", autonomy: "manual" });
    const reset = resetOrgRole(record, v2);
    expect(reset.customized).toBe(false);
    expect(reset.autonomy).toBeNull();
    expect(resolveEffectiveRole(v2, reset).content.name).toBe("Reviewer");
    expect(isRoleUpdateAvailable(2, reset)).toBe(false);
  });
});

describe("UpdateOrgRoleInputSchema", () => {
  it("rejects an empty edit and unknown fields", () => {
    expect(UpdateOrgRoleInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateOrgRoleInputSchema.safeParse({ id: "x" }).success).toBe(false);
  });

  it("rejects a run profile key outside the run level pattern", () => {
    expect(UpdateOrgRoleInputSchema.safeParse({ defaultRunProfile: "Not A Key" }).success).toBe(false);
  });
});

describe("ROLE_TEMPLATE_SEEDS", () => {
  it("seeds the five templates with unique slugs and valid handoff targets", () => {
    const slugs = ROLE_TEMPLATE_SEEDS.map((seed) => seed.slug);
    expect(new Set(slugs).size).toBe(5);
    for (const seed of ROLE_TEMPLATE_SEEDS) {
      for (const target of seed.content.handoffTargets) {
        expect(slugs).toContain(target);
      }
    }
  });
});
