import { describe, expect, it } from "vitest";
import { parseActivityReadout } from "./activity-read";

const TIMESTAMP = "2026-12-03T12:00:00.000Z";
const NEWER = "2026-12-03T12:00:10.000Z";
const NOW = Date.parse(NEWER);

describe("T3 activity readout", () => {
  it("uses updated item timestamps without exposing sensitive command text", () => {
    const readout = parseActivityReadout(
      {
        thread: { status: "running", updatedAt: TIMESTAMP },
        items: [
          {
            itemId: "command",
            type: "command_execution",
            createdAt: TIMESTAMP,
            updatedAt: NEWER,
            text: "curl --header 'Authorization: secret'",
            title: "secret",
          },
        ],
      },
      NOW,
    );
    expect(readout.activity).toEqual({
      kind: "command",
      label: "running command",
      startedAt: TIMESTAMP,
      lastEventAt: NEWER,
    });
    expect(JSON.stringify(readout)).not.toContain("secret");
  });

  it("uses pending questions instead of a previous command as the current action", () => {
    const readout = parseActivityReadout(
      {
        thread: { status: "waiting", pendingRequestCount: 1, updatedAt: NEWER },
        items: [{ itemId: "command", type: "command_execution", updatedAt: TIMESTAMP }],
      },
      NOW,
    );
    expect(readout).toMatchObject({
      state: "waiting_for_approval",
      activity: { kind: "waiting", label: "waiting for approval" },
    });
  });

  it("uses recent run status for idle threads and ignores synthetic PR watches", () => {
    const readout = parseActivityReadout(
      {
        thread: { status: "idle", updatedAt: NEWER },
        recentRuns: [{ status: "completed" }],
        pendingBackgroundTasks: ["pull-request-watch:123"],
      },
      NOW,
    );
    expect(readout.state).toBe("finished");
  });

  it("selects an in-place command update over a later-positioned older item", () => {
    const readout = parseActivityReadout(
      {
        thread: { status: "running", updatedAt: TIMESTAMP },
        items: [
          { itemId: "command", type: "command_execution", updatedAt: NEWER },
          { itemId: "thinking", type: "reasoning", updatedAt: TIMESTAMP },
        ],
      },
      NOW,
    );
    expect(readout.key).toBe("command");
  });
});
