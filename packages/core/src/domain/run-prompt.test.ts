import { describe, expect, it } from "vitest";
import { composeRunPrompt } from "./run-prompt";

const ROLE = { name: "Code Reviewer", systemPrompt: "Review with tests." };

describe("composeRunPrompt", () => {
  it("orders org base prompt, role, brief, task and handoff", () => {
    const prompt = composeRunPrompt({
      orgBasePrompt: "Base.",
      role: ROLE,
      projectBrief: "Brief.",
      taskPrompt: "# BIT-1: Task",
      handoffPacket: "Handoff.",
    });
    expect(prompt).toBe(
      "Base.\n\n## Role: Code Reviewer\n\nReview with tests.\n\nBrief.\n\n# BIT-1: Task\n\nHandoff.",
    );
  });

  it("omits blank optional sections instead of leaving empty headings", () => {
    const prompt = composeRunPrompt({ orgBasePrompt: "  ", role: ROLE, projectBrief: "", taskPrompt: "# BIT-1" });
    expect(prompt).toBe("## Role: Code Reviewer\n\nReview with tests.\n\n# BIT-1");
  });
});
