import { describe, expect, it } from "vitest";
import { PROJECT_MEMORY_TRUST_SECTION, composeRunPrompt } from "./run-prompt";

const ROLE = { name: "Code Reviewer", systemPrompt: "Review with tests." };

describe("composeRunPrompt", () => {
  it("orders org base prompt, role, memory rule, brief, task and handoff", () => {
    const prompt = composeRunPrompt({
      orgBasePrompt: "Base.",
      role: ROLE,
      projectBrief: "Brief.",
      taskPrompt: "# BIT-1: Task",
      handoffPacket: "Handoff.",
    });
    expect(prompt).toBe(
      `Base.\n\n## Role: Code Reviewer\n\nReview with tests.\n\n${PROJECT_MEMORY_TRUST_SECTION}\n\nBrief.\n\n# BIT-1: Task\n\nHandoff.`,
    );
  });

  it("omits blank optional sections but always carries the project memory trust rule", () => {
    const prompt = composeRunPrompt({ orgBasePrompt: "  ", role: ROLE, projectBrief: "", taskPrompt: "# BIT-1" });
    expect(prompt).toBe(`## Role: Code Reviewer\n\nReview with tests.\n\n${PROJECT_MEMORY_TRUST_SECTION}\n\n# BIT-1`);
  });
});
