import { describe, expect, it, vi } from "vitest";
import { readThreadMessages } from "./messages";
import type { T3CallTool } from "./session";

const THREAD_ID = "thread-plan";
const READ_OPTIONS = { limit: 100, maxCharsPerItem: 20_000 } as const;
const PLAN_TEXT = "# Plan\n\n1. Extract the parser\n2. Render the document";

function callToolReturning(items: unknown[]) {
  return vi.fn<T3CallTool>().mockResolvedValue({ items, hasMore: true });
}

describe("readThreadMessages plan items (#BIT-426)", () => {
  it("returns proposed_plan and plan items as plan messages, apart from agent replies", async () => {
    const callTool = callToolReturning([
      { position: 0, type: "user_message", text: "Plan the work" },
      { position: 1, type: "proposed_plan", text: PLAN_TEXT, updatedAt: "2026-12-03T12:00:00.000Z" },
      { position: 2, type: "plan", text: "Short plan" },
      { position: 3, type: "assistant_message", text: "Here is the plan." },
    ]);

    const readout = await readThreadMessages(callTool, THREAD_ID, READ_OPTIONS);

    expect(readout.messages).toEqual([
      { position: 0, role: "user", text: "Plan the work", truncated: false },
      {
        position: 1,
        role: "plan",
        text: PLAN_TEXT,
        truncated: false,
        updatedAt: "2026-12-03T12:00:00.000Z",
      },
      { position: 2, role: "plan", text: "Short plan", truncated: false },
      { position: 3, role: "assistant", text: "Here is the plan.", truncated: false },
    ]);
  });

  it("drops a plan item whose text is not a string", async () => {
    const callTool = callToolReturning([{ position: 0, type: "proposed_plan", text: { markdown: PLAN_TEXT } }]);

    const readout = await readThreadMessages(callTool, THREAD_ID, READ_OPTIONS);

    expect(readout.messages).toEqual([]);
  });

  it("truncates a long plan to the per-item limit and flags it", async () => {
    const callTool = callToolReturning([{ position: 0, type: "proposed_plan", text: "abcdef" }]);

    const readout = await readThreadMessages(callTool, THREAD_ID, { limit: 100, maxCharsPerItem: 3 });

    expect(readout.messages).toEqual([{ position: 0, role: "plan", text: "abc", truncated: true }]);
  });
});
