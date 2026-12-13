import { describe, expect, it } from "vitest";
import { PROJECT_T3_DISTILL_SUMMARY_MAX, type T3ThreadMessage } from "@bitig/core";
import { buildDistillFollowUp, extractDistillResult } from "./distill";

const REQUESTED_AT = "2026-12-05T10:00:00.000Z";

function message(position: number, role: T3ThreadMessage["role"], text: string): T3ThreadMessage {
  return { position, role, text, truncated: false };
}

function replyWith(payload: unknown): string {
  return `Here is the distillation.\n\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;
}

describe("buildDistillFollowUp (BIT-276)", () => {
  it("asks for proposed tasks instead of writes, and names the run levels and existing drafts", () => {
    const prompt = buildDistillFollowUp({
      requestedAt: REQUESTED_AT,
      runLevels: [{ key: "cheap", description: "Small edits" }],
      draftedTitles: ["Add schema"],
    });

    expect(prompt).not.toContain("add_task");
    expect(prompt).toContain("cheap (Small edits)");
    expect(prompt).toContain('leave these out: ["Add schema"]');
    expect(prompt).toContain(`"requestedAt": "${REQUESTED_AT}"`);
  });
});

describe("extractDistillResult (BIT-276)", () => {
  it("returns the summary, decisions and open questions from the reply to this request", () => {
    const messages = [
      message(0, "user", "Let's pick a storage engine."),
      message(
        1,
        "assistant",
        replyWith({
          requestedAt: REQUESTED_AT,
          summary: "D1 for the first release.",
          decisions: ["Use D1 for storage"],
          openQuestions: ["Do we need offline sync?"],
          tasks: [{ key: "schema", title: "Add schema", description: "Create the schema." }],
        }),
      ),
    ];

    expect(extractDistillResult(messages, REQUESTED_AT)).toEqual({
      requestedAt: REQUESTED_AT,
      summary: "D1 for the first release.",
      decisions: ["Use D1 for storage"],
      openQuestions: ["Do we need offline sync?"],
      tasks: [{ key: "schema", title: "Add schema", description: "Create the schema." }],
    });
  });

  it("reads the reply when T3 delivers it as a plan document (plan mode)", () => {
    const messages = [
      message(
        0,
        "plan",
        replyWith({
          requestedAt: REQUESTED_AT,
          summary: "Ship it.",
          decisions: [],
          openQuestions: [],
          tasks: [],
        }),
      ),
    ];

    expect(extractDistillResult(messages, REQUESTED_AT)).toMatchObject({ summary: "Ship it." });
  });

  it("ignores a reply that echoes an older request", () => {
    const messages = [
      message(
        1,
        "assistant",
        replyWith({
          requestedAt: "2026-12-01T00:00:00.000Z",
          summary: "old",
          decisions: [],
          openQuestions: [],
          tasks: [],
        }),
      ),
    ];

    expect(extractDistillResult(messages, REQUESTED_AT)).toBeUndefined();
  });

  it("ignores blocks written by the person and replies that are not valid JSON", () => {
    const messages = [
      message(
        0,
        "user",
        replyWith({ requestedAt: REQUESTED_AT, summary: "pasted", decisions: [], openQuestions: [], tasks: [] }),
      ),
      message(1, "assistant", "```json\n{ not json\n```"),
    ];

    expect(extractDistillResult(messages, REQUESTED_AT)).toBeUndefined();
  });

  it("waits while the agent has not replied yet", () => {
    expect(extractDistillResult([message(0, "user", "Distill this conversation.")], REQUESTED_AT)).toBeUndefined();
  });

  it("caps an oversized summary so the stored thread stays readable", () => {
    const messages = [
      message(
        1,
        "assistant",
        replyWith({
          requestedAt: REQUESTED_AT,
          summary: "s".repeat(PROJECT_T3_DISTILL_SUMMARY_MAX + 50),
          decisions: [],
          openQuestions: [],
          tasks: [],
        }),
      ),
    ];

    expect(extractDistillResult(messages, REQUESTED_AT)?.summary).toHaveLength(PROJECT_T3_DISTILL_SUMMARY_MAX);
  });
});
