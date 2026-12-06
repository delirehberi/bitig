import { describe, expect, it } from "vitest";
import { ROLE_BUDGET_TOKENS_MAX, type OrgRoleView } from "@bitig/core";
import { draftError, draftFromRole, parseBudget, parseList, patchFromDraft } from "./role-draft";

const ROLE: OrgRoleView = {
  templateId: "01a30000-0000-7000-8000-000000000003",
  slug: "code-reviewer",
  templateVersion: 1,
  forkedFromVersion: 1,
  customized: false,
  updateAvailable: false,
  overriddenFields: [],
  updateChanges: [],
  autonomy: "supervised",
  budgetTokens: null,
  content: {
    name: "Code Reviewer",
    description: "Reviews changes.",
    systemPrompt: "Review carefully.",
    capabilities: ["code-review", "security-review"],
    toolAllowlist: ["get_task"],
    defaultRunProfile: "strong",
    handoffTargets: ["junior-web-developer"],
  },
};

describe("role draft", () => {
  it("splits comma lists and drops empty items", () => {
    expect(parseList(" a, ,b ,, c ")).toEqual(["a", "b", "c"]);
  });

  it("accepts an empty or whole-number budget and rejects anything else", () => {
    expect(parseBudget("")).toBeNull();
    expect(parseBudget("5000")).toBe(5000);
    expect(parseBudget("12.5")).toBeUndefined();
    expect(parseBudget("-1")).toBeUndefined();
    expect(parseBudget(String(ROLE_BUDGET_TOKENS_MAX + 1))).toBeUndefined();
  });

  it("sends only the fields that changed", () => {
    const draft = { ...draftFromRole(ROLE), systemPrompt: "Review with tests.", capabilities: "code-review" };
    expect(patchFromDraft(draft, ROLE)).toEqual({
      systemPrompt: "Review with tests.",
      capabilities: ["code-review"],
    });
  });

  it("sends nothing when the draft matches the role", () => {
    expect(patchFromDraft(draftFromRole(ROLE), ROLE)).toBeNull();
  });

  it("refuses a budget that would silently clear to null", () => {
    expect(draftError({ ...draftFromRole(ROLE), budgetTokens: "lots" })).not.toBeNull();
    expect(draftError(draftFromRole(ROLE))).toBeNull();
  });
});
