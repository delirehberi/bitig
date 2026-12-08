import { describe, expect, it, vi } from "vitest";
import { readThreadLiveStatus } from "./live-status";
import type { T3CallTool } from "./session";

const THREAD_ID = "thread-1";
const OBSERVED_NOTICE = "Usage Limit Reached\nYour limit will reset in 4 days, 10 hours";

/** A thread that T3 reports as completed, whose latest turn ended on `lastReply`. */
function completedTurnTool(lastReply: string): T3CallTool {
  const items = [
    { type: "user_message", text: "Continue the task" },
    { type: "assistant_message", text: lastReply },
  ];
  const threadRead = {
    thread: { status: "completed", itemCount: items.length },
    items,
    recentRuns: [{ status: "completed" }],
  };
  return vi.fn<T3CallTool>((name, args) => {
    if (name === "t3_thread_read") {
      return Promise.resolve(args.view === "activity" ? { items, hasMore: false } : threadRead);
    }
    if (name === "t3_pending_request") return Promise.resolve({ requestIds: [] });
    return Promise.resolve({});
  });
}

describe("readThreadLiveStatus on a completed turn (#BIT-421)", () => {
  it("reports the observed usage-limit notice as a failed run with its stop reason", async () => {
    const readout = await readThreadLiveStatus(completedTurnTool(OBSERVED_NOTICE), THREAD_ID);

    expect(readout.stopReason).toBe(OBSERVED_NOTICE);
    expect(readout.thread?.status).toBe("failed");
    expect(readout.recentRuns?.[0]?.status).toBe("failed");
  });

  it("keeps an ordinary reply that mentions a usage limit as a completed turn", async () => {
    const reply = "Usage limit reached is a common problem. Here is how I would debug it.";
    const readout = await readThreadLiveStatus(completedTurnTool(reply), THREAD_ID);

    expect(readout.stopReason).toBeUndefined();
    expect(readout.thread?.status).toBe("completed");
  });

  it("still reports the provider NOT_FOUND message as a failed run (#BIT-336)", async () => {
    const readout = await readThreadLiveStatus(completedTurnTool("Requested entity was not found."), THREAD_ID);

    expect(readout.stopReason).toBe("Requested entity was not found.");
    expect(readout.thread?.status).toBe("failed");
  });
});
