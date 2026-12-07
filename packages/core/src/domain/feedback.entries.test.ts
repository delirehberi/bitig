import { describe, expect, it } from "vitest";
import { createTestRuntime } from "../testing/fixtures";
import { CreateFeedbackEntryInputSchema, FEEDBACK_ENTRY_OUTCOMES, FeedbackEntryOutcomeSchema, FeedbackEntrySchema, buildFeedbackEntry, cloneFeedbackEntry } from "./feedback";

const ORG_ID = "0192f0c8-7b4a-7c3e-8f12-3456789abcde";

const PROJECT_ID = "0192f0c8-7b4a-7c3e-9f12-3456789abcdf";

const FORM_ID = "0192f0c8-7b4a-7c3e-af12-3456789abce0";

const TASK_ID = "0192f0c8-7b4a-7c3e-bf12-3456789abce1";

describe("FeedbackEntry schemas and outcomes", () => {
  it("supports all 5 entry outcomes: pending, approved, rejected, spam, merged", () => {
    expect(FEEDBACK_ENTRY_OUTCOMES).toEqual([
      "pending",
      "approved",
      "rejected",
      "spam",
      "merged",
    ]);
    for (const outcome of FEEDBACK_ENTRY_OUTCOMES) {
      expect(FeedbackEntryOutcomeSchema.parse(outcome)).toBe(outcome);
    }
    expect(FeedbackEntryOutcomeSchema.safeParse("archived").success).toBe(false);
  });

  it("builds a FeedbackEntry and truncates long user-agent strings to 300 chars", () => {
    const runtime = createTestRuntime();
    const entry = buildFeedbackEntry(
      {
        taskId: TASK_ID,
        formId: FORM_ID,
        orgId: ORG_ID,
        projectId: PROJECT_ID,
        category: "Bug",
        submitterEmail: "  Visitor@Example.com ",
        submitterName: "Jane Doe",
        pageUrl: "https://example.com/pricing",
        ipHash: "hmac_ip_123",
        bodyHash: "hmac_body_456",
        userAgent: "Mozilla/5.0-".repeat(40),
        spamScore: 15,
      },
      runtime,
    );

    expect(entry.outcome).toBe("pending");
    expect(entry.submitterEmail).toBe("visitor@example.com");
    expect(entry.userAgent).toHaveLength(300);
    expect(FeedbackEntrySchema.parse(entry)).toEqual(entry);
    expect(cloneFeedbackEntry(entry)).toEqual(entry);

    const spamEntry = CreateFeedbackEntryInputSchema.parse({
      formId: FORM_ID,
      orgId: ORG_ID,
      projectId: PROJECT_ID,
      outcome: "spam",
      spamScore: 120,
    });
    expect(spamEntry.taskId).toBeNull();
    expect(spamEntry.outcome).toBe("spam");
  });
});
