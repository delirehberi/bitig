import { describe, expect, it, vi } from "vitest";
import type { AgentRun, ChecklistItem, RunStuck } from "@bitig/core";
import { RunActivityPoller } from "./activity-poller";
import { parseActivityReadout, type ActivityReadout } from "./activity-read";
import { DEFAULT_STUCK_THRESHOLDS } from "./stuck-detector";
import { streamItems, stuckEvents } from "./stuck-events";

const START = Date.parse("2026-12-03T12:00:00.000Z");
const at = (offset: number) => new Date(START + offset).toISOString();
const RUN: AgentRun = {
  id: "run",
  taskId: "task",
  t3ProjectId: "project",
  threadId: "thread",
  state: "working",
  startedAt: at(0),
  updatedAt: at(0),
};
const STEP: ChecklistItem = { text: "Implement", done: false, startedAt: at(0) };

function event(index: number, type = "command_execution", text = "$ make test\nfailed", status = "failed") {
  return { itemId: `item-${String(index)}`, type, text, status, updatedAt: at(index * 1_000) };
}

function fixture() {
  let now = START;
  let readout: ActivityReadout = parseActivityReadout({ thread: { status: "running", updatedAt: at(0) } }, now);
  const alerts: RunStuck[] = [];
  const publish = vi.fn();
  const alert = vi.fn((_run: AgentRun, found: RunStuck) => {
    alerts.push(found);
    return Promise.resolve();
  });
  const poller = new RunActivityPoller({ read: () => Promise.resolve(readout), now: () => now, publish, alert });
  poller.track(RUN);
  async function poll(
    input: {
      items?: unknown[];
      elapsed?: number;
      checklist?: ChecklistItem[];
      state?: string;
      thresholds?: Partial<typeof DEFAULT_STUCK_THRESHOLDS>;
      lastEventAt?: string;
    } = {},
  ) {
    now = START + (input.elapsed ?? 30_000);
    const payload = {
      thread: {
        status: input.state ?? "running",
        updatedAt: input.lastEventAt ?? at(input.elapsed ?? 0),
        pendingRequestCount: input.state === "waiting" ? 1 : 0,
      },
      items: input.items ?? [],
    };
    readout = {
      ...parseActivityReadout(payload, now),
      detection: {
        events: await stuckEvents(streamItems(payload.items)),
        checklist: input.checklist ?? [STEP],
        thresholds: { ...DEFAULT_STUCK_THRESHOLDS, ...input.thresholds },
      },
    };
    await poller.poll();
  }
  return { poll, poller, alerts, alert, publish };
}

describe("stream stuck alerts", () => {
  it("posts exactly one idle alert after the configured interval, with an amber live snapshot", async () => {
    const test = fixture();
    await test.poll({ items: [event(0, "reasoning", "thinking", "completed")], elapsed: 0 });
    await test.poll({ lastEventAt: at(0), elapsed: 60_001, thresholds: { idleMs: 60_000 } });
    await test.poll({ lastEventAt: at(0), elapsed: 65_000, thresholds: { idleMs: 60_000 } });
    expect(test.alerts.map((alert) => alert.reason)).toEqual(["idle"]);
    expect(test.poller.snapshots()[0]?.activity?.stuck?.reason).toBe("idle");
  });

  it("counts failed commands once across overlapping tails and in-place updates, without exposing secrets", async () => {
    const test = fixture();
    const items = [1, 2, 3].map((index) => event(index, "command_execution", "$ curl --token secret\nrequest failed"));
    await test.poll({ items: items.slice(0, 2) });
    await test.poll({ items });
    await test.poll({ items: items.map((item) => ({ ...item, updatedAt: at(20_000) })) });
    expect(test.alerts.map((alert) => alert.reason)).toEqual(["command_loop"]);
    expect(test.alerts[0]?.lines).toHaveLength(3);
    expect(JSON.stringify(test.poller.snapshots())).not.toContain("secret");
    expect(JSON.stringify(test.alerts)).not.toContain("secret");
  });

  it("resets the failure streak on success or a different command", async () => {
    const test = fixture();
    await test.poll({
      items: [
        event(1),
        event(2),
        event(3, "command_execution", "$ make test\npassed", "completed"),
        event(4),
        event(5),
      ],
    });
    await test.poll({ items: [event(6, "command_execution", "$ make build\nfailed"), event(7), event(8)] });
    expect(test.alerts).toEqual([]);
  });

  it("does not join failure streaks across an unreadable command", async () => {
    const test = fixture();
    await test.poll({ items: [event(1), event(2), event(3, "command_execution", "unavailable"), event(4), event(5)] });
    expect(test.alerts).toEqual([]);
  });

  it("does not treat truncated command prefixes with titles as identical commands", async () => {
    const test = fixture();
    const items = [1, 2, 3].map((index) => ({
      ...event(index, "command_execution", "$ make"),
      title: "Command",
      textTruncated: true,
    }));
    await test.poll({ items });
    expect(test.alerts).toEqual([]);
  });

  it("posts one edit-loop alert only after more than K edits within a doing step", async () => {
    const test = fixture();
    const items = Array.from({ length: 7 }, (_, index) =>
      event(index + 1, "file_change", "src/task.ts\nchanged", "completed"),
    );
    await test.poll({ items: items.slice(0, 5) });
    expect(test.alerts).toEqual([]);
    await test.poll({ items });
    await test.poll({ items });
    expect(test.alerts.map((alert) => alert.reason)).toEqual(["edit_loop"]);
  });

  it("ignores edits before the current step and resets counts when the step changes", async () => {
    const test = fixture();
    const items = Array.from({ length: 5 }, (_, index) => event(index + 1, "file_change", "src/task.ts", "completed"));
    await test.poll({ items });
    const next = { text: "Test", done: false, startedAt: at(6_000) };
    await test.poll({ items: [...items, event(7, "file_change", "src/task.ts", "completed")], checklist: [next] });
    expect(test.alerts).toEqual([]);
  });

  it("posts one slow-step alert against completed peers, but not for waits or a first step", async () => {
    const test = fixture();
    const checklist = [
      { text: "Read", done: true, startedAt: at(0), completedAt: at(60_000) },
      { text: "Implement", done: false, startedAt: at(60_000) },
    ];
    await test.poll({ elapsed: 350_000 });
    await test.poll({ elapsed: 700_000 });
    expect(test.alerts).toEqual([]);
    await test.poll({ elapsed: 700_000, checklist });
    await test.poll({ elapsed: 710_000, checklist });
    expect(test.alerts.map((alert) => alert.reason)).toEqual(["slow_step"]);
    const waiting = fixture();
    await waiting.poll({ elapsed: 350_000 });
    await waiting.poll({ elapsed: 700_000, checklist, state: "waiting" });
    expect(waiting.alerts).toEqual([]);
  });

  it("retries persistence failures without recounting events", async () => {
    const test = fixture();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    test.alert.mockRejectedValueOnce(new Error("D1 unavailable"));
    const items = [1, 2, 3].map((index) => event(index));
    await test.poll({ items });
    await test.poll({ items });
    await test.poll({ items });
    expect(test.alerts).toHaveLength(1);
    expect(test.alert).toHaveBeenCalledTimes(2);
    warning.mockRestore();
  });

  it("does not alert on a representative large run with normal edits, checks, and plan progress", async () => {
    const test = fixture();
    for (let step = 0; step < 8; step += 1) {
      const items = Array.from({ length: 30 }, (_, index) =>
        event(
          step * 30 + index,
          index % 2 === 0 ? "file_change" : "command_execution",
          index % 2 === 0 ? `src/file-${String(index)}.ts` : "$ make test\npassed",
          "completed",
        ),
      );
      await test.poll({
        items,
        elapsed: (step + 1) * 30_000,
        checklist: [{ text: `Step ${String(step)}`, done: false, startedAt: at(step * 30_000) }],
      });
    }
    expect(test.alerts).toEqual([]);
    expect(test.poller.snapshots()[0]?.activity?.stuck).toBeUndefined();
  });
});
