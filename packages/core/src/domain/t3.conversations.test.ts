import { describe, expect, it } from "vitest";

describe("conversation titles and management schema (#BIT-273)", () => {
  it("derives readable 3-6 word titles from prompts or assistant replies and stays idempotent", async () => {
    const { deriveProjectT3ShortTitle, PROJECT_T3_SHORT_TITLE_MAX_WORDS } = await import("./t3");

    const fromLongPrompt = deriveProjectT3ShortTitle({
      promptOrTitle:
        "Can you please help me investigate why D1 foreign keys fail during local migrations?",
      assistantReply: "I checked schema.ts and found the table drop order issue.",
    });
    expect(fromLongPrompt).toBe("Investigate why D1 foreign keys fail");
    expect(fromLongPrompt.split(/\s+/).length).toBeLessThanOrEqual(PROJECT_T3_SHORT_TITLE_MAX_WORDS);
    expect(
      deriveProjectT3ShortTitle({
        promptOrTitle: fromLongPrompt,
        assistantReply: "Follow-up assistant message on turn two.",
      }),
    ).toBe(fromLongPrompt);

    const fromGreeting = deriveProjectT3ShortTitle({
      promptOrTitle: "hi!",
      assistantReply: "## Audit auth session cookie expiration across worker routes\nDetails follow.",
    });
    expect(fromGreeting).toBe("Audit auth session cookie expiration across");
    expect(fromGreeting.split(/\s+/).length).toBeLessThanOrEqual(PROJECT_T3_SHORT_TITLE_MAX_WORDS);

    expect(
      deriveProjectT3ShortTitle({
        promptOrTitle: "Check node",
        assistantReply: "Node v22.11.0 is installed.",
      }),
    ).toBe("Check node");
  });

  it("validates UpdateProjectT3ThreadInputSchema requiring at least one mutation field", async () => {
    const { UpdateProjectT3ThreadInputSchema } = await import("./t3");

    expect(UpdateProjectT3ThreadInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateProjectT3ThreadInputSchema.safeParse({ title: "   " }).success).toBe(false);
    expect(UpdateProjectT3ThreadInputSchema.safeParse({ title: "x".repeat(121) }).success).toBe(false);
    expect(UpdateProjectT3ThreadInputSchema.safeParse({ pinned: true, extra: 1 }).success).toBe(false);

    expect(
      UpdateProjectT3ThreadInputSchema.parse({
        title: "  Release checklist review  ",
        pinned: true,
        archived: false,
      }),
    ).toEqual({
      title: "Release checklist review",
      pinned: true,
      archived: false,
    });
  });
});
