import { describe, expect, it } from "vitest";
import {
  ReplyToT3RunInputSchema,
  T3ModelCapabilitySchema,
  buildT3ModelSwitchComment,
  buildT3ModelSwitchNotice,
  canSwitchT3Model,
  formatT3ModelSelection,
  isSameT3ModelSelection,
} from "./t3";

describe("T3 model switching (BIT-119)", () => {
  it("allows a switch only when the thread waits or its turn has ended", () => {
    expect(canSwitchT3Model("waiting_for_approval")).toBe(true);
    expect(canSwitchT3Model("finished")).toBe(true);
    expect(canSwitchT3Model("stopped")).toBe(true);
    expect(canSwitchT3Model("failed")).toBe(true);
    expect(canSwitchT3Model("queued")).toBe(false);
    expect(canSwitchT3Model("working")).toBe(false);
    expect(canSwitchT3Model("offline")).toBe(false);
  });

  it("compares selections by provider, model and option values in any order", () => {
    const base = {
      providerInstanceId: "claudeAgent",
      model: "claude-opus-5-5",
      options: [
        { id: "effort", value: "high" },
        { id: "fastMode", value: false },
      ],
    };
    expect(isSameT3ModelSelection(base, { ...base, options: [...base.options].reverse() })).toBe(true);
    expect(isSameT3ModelSelection(base, { ...base, model: "claude-sonnet-5-5" })).toBe(false);
    expect(isSameT3ModelSelection(base, { ...base, providerInstanceId: "antigravity" })).toBe(false);
    expect(isSameT3ModelSelection(base, { ...base, options: [{ id: "effort", value: "high" }] })).toBe(false);
    expect(
      isSameT3ModelSelection(base, {
        ...base,
        options: [
          { id: "effort", value: "low" },
          { id: "fastMode", value: false },
        ],
      }),
    ).toBe(false);
    expect(
      isSameT3ModelSelection(
        { providerInstanceId: "codex", model: "gpt-6-sol" },
        { providerInstanceId: "codex", model: "gpt-6-sol", options: [] },
      ),
    ).toBe(true);
  });

  it("formats selections and builds the switch comment and notice", () => {
    expect(
      formatT3ModelSelection({
        providerInstanceId: "codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "high" }],
      }),
    ).toBe("gpt-6-sol (codex, reasoningEffort: high)");
    expect(formatT3ModelSelection({ model: "claude-opus-5-5" })).toBe("claude-opus-5-5");
    expect(formatT3ModelSelection({})).toBe("the default model");
    expect(buildT3ModelSwitchComment("a", "b")).toBe("Model switched from a to b.");
    const notice = buildT3ModelSwitchNotice("BIT-119", "gpt-6-sol");
    expect(notice).toContain("The thread switched to gpt-6-sol.");
    expect(notice).toContain('resume_from_checkpoint({ taskId: "BIT-119" }) if that tool is available');
    expect(notice).toContain('otherwise call get_task({ id: "BIT-119" })');
    expect(notice).toContain("A missing checkpoint tool is not a blocker.");
  });

  it("validates reply input and capability options", () => {
    expect(ReplyToT3RunInputSchema.safeParse({ body: "  " }).success).toBe(false);
    expect(
      ReplyToT3RunInputSchema.safeParse({
        body: "Go on",
        modelSelection: {
          providerInstanceId: "codex",
          model: "gpt-6-sol",
          options: [{ id: "reasoningEffort", value: "high" }],
        },
        freshSession: true,
      }).success,
    ).toBe(true);
    expect(ReplyToT3RunInputSchema.safeParse({ body: "Go on", freshSession: "yes" }).success).toBe(false);
    expect(ReplyToT3RunInputSchema.safeParse({ body: "Go on", modelSelection: { model: "x" } }).success).toBe(false);
    expect(
      T3ModelCapabilitySchema.safeParse({
        providerInstanceId: "claudeAgent",
        model: "claude-opus-5-5",
        options: [{ id: "fastMode", values: [false, true] }],
      }).success,
    ).toBe(true);
  });
});
