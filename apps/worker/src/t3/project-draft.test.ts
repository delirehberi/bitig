import { describe, expect, it } from "vitest";
import type { T3ThreadMessage } from "@bitig/core";
import { buildProjectDraftFollowUp, extractProjectDraft } from "./project-draft";

const REQUESTED_AT = "2026-12-06T10:00:00.000Z";

function reply(payload: unknown): T3ThreadMessage {
  return {
    position: 1,
    role: "assistant",
    text: `Draft below.\n\n\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``,
    truncated: false,
  };
}

const DRAFT = {
  requestedAt: REQUESTED_AT,
  name: "Habit Tracker",
  key: "HAB",
  kind: "personal",
  description: "Track daily habits.",
  tasks: [{ title: "Sketch the data model", description: "Habits and check-ins." }],
};

describe("project draft (BIT-277)", () => {
  it("asks for a reply that echoes the request timestamp", () => {
    expect(buildProjectDraftFollowUp(REQUESTED_AT)).toContain(`"requestedAt": "${REQUESTED_AT}"`);
  });

  it("reads the draft that answers the pending request", () => {
    expect(extractProjectDraft([reply(DRAFT)], REQUESTED_AT)).toEqual({
      name: "Habit Tracker",
      key: "HAB",
      kind: "personal",
      description: "Track daily habits.",
      tasks: [{ title: "Sketch the data model", description: "Habits and check-ins." }],
    });
  });

  it("ignores a draft for an older request", () => {
    expect(
      extractProjectDraft([reply({ ...DRAFT, requestedAt: "2026-12-05T10:00:00.000Z" })], REQUESTED_AT),
    ).toBeUndefined();
  });

  it("keeps the draft when the agent's key is invalid, leaving the key for the person to type", () => {
    const draft = extractProjectDraft([reply({ ...DRAFT, key: "1 bad key" })], REQUESTED_AT);
    expect(draft).toMatchObject({ name: "Habit Tracker" });
    expect(draft).not.toHaveProperty("key");
  });

  it("rejects a draft with an unknown project kind", () => {
    expect(extractProjectDraft([reply({ ...DRAFT, kind: "startup" })], REQUESTED_AT)).toBeUndefined();
  });
});
