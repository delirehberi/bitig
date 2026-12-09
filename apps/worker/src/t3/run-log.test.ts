import type { AgentRun } from "@bitig/core";
import { describe, expect, it, vi } from "vitest";
import { parseRunLogItems, readRunLogPage, RUN_LOG_PAGE_SIZE } from "./run-log";

type ToolCall = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

const RUN_ID = "01a23d38-998c-7080-be6e-0a53a11eed8b";
const THREAD_ID = "thread-1";
const EARLIER = "2026-12-03T12:00:00.000Z";
const LATER = "2026-12-03T12:00:10.000Z";

function fakeRun(): AgentRun {
  return { id: RUN_ID, threadId: THREAD_ID } as AgentRun;
}

describe("parseRunLogItems", () => {
  it("maps T3 item types to run log kinds and keeps the item position and text", () => {
    const entries = parseRunLogItems([
      { position: 0, type: "user_message", text: "fix it", updatedAt: EARLIER },
      { position: 1, type: "command_execution", text: "pnpm test", createdAt: LATER, updatedAt: LATER },
      { position: 2, type: "file_change", title: "src/a.ts", updatedAt: LATER },
    ]);
    expect(entries).toEqual([
      { position: 0, kind: "user", label: "You", text: "fix it", at: EARLIER },
      { position: 1, kind: "command", label: "Ran command", text: "pnpm test", at: LATER },
      { position: 2, kind: "edit", label: "Changed file", text: "src/a.ts", at: LATER },
    ]);
  });

  it("skips malformed items instead of failing the whole page", () => {
    const entries = parseRunLogItems([
      { type: "command_execution", updatedAt: EARLIER },
      { position: 1, type: "reasoning", updatedAt: "not a timestamp" },
      { position: 2, type: "reasoning", updatedAt: LATER },
      "not an object",
    ]);
    expect(entries.map((entry) => entry.position)).toEqual([2]);
  });

  it("classifies a proposed_plan item as a plan entry, not as other (#BIT-426)", () => {
    const entries = parseRunLogItems([
      { position: 5, type: "proposed_plan", text: "# Plan\n\n1. Do it", updatedAt: LATER },
    ]);
    expect(entries).toEqual([{ position: 5, kind: "thinking", label: "Plan", text: "# Plan\n\n1. Do it", at: LATER }]);
  });

  it("labels an unknown item type as other, using its type as the label", () => {
    expect(parseRunLogItems([{ position: 0, type: "mcp_elicitation", updatedAt: EARLIER }])).toEqual([
      { position: 0, kind: "other", label: "mcp_elicitation", at: EARLIER },
    ]);
  });

  it("returns nothing when T3 sends no item list", () => {
    expect(parseRunLogItems(undefined)).toEqual([]);
  });
});

describe("readRunLogPage", () => {
  it("reads one page of the run's thread after the given position and reports where to resume", async () => {
    const callTool = vi.fn<ToolCall>(() =>
      Promise.resolve({
        items: [{ position: 5, type: "command_execution", updatedAt: LATER }],
        nextPosition: 5,
        hasMore: true,
      }),
    );
    const client = { withSession: (run: (tool: ToolCall) => Promise<unknown>) => run(callTool) };
    const signal = new AbortController().signal;

    const page = await readRunLogPage(client as never, fakeRun(), { afterPosition: 4, signal });

    expect(callTool).toHaveBeenCalledWith(
      "t3_thread_read",
      expect.objectContaining({
        threadId: THREAD_ID,
        view: "activity",
        limit: RUN_LOG_PAGE_SIZE,
        afterPosition: 4,
      }),
    );
    expect(page).toEqual({
      runId: RUN_ID,
      entries: [{ position: 5, kind: "command", label: "Ran command", at: LATER }],
      nextPosition: 5,
      hasMore: true,
    });
  });

  it("falls back to the last entry's position when T3 omits nextPosition, and starts at the beginning without a cursor", async () => {
    const callTool = vi.fn<ToolCall>(() =>
      Promise.resolve({
        items: [{ position: 0, type: "user_message", text: "hi", updatedAt: EARLIER }],
        hasMore: false,
      }),
    );
    const client = { withSession: (run: (tool: ToolCall) => Promise<unknown>) => run(callTool) };

    const page = await readRunLogPage(client as never, fakeRun(), { signal: new AbortController().signal });

    expect(callTool.mock.calls[0]?.[1]).not.toHaveProperty("afterPosition");
    expect(page.nextPosition).toBe(0);
    expect(page.hasMore).toBe(false);
  });
});
