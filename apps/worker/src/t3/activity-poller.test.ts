import { describe, expect, it, vi } from "vitest";
import type { AgentRun, RealtimeEvent } from "@bitig/core";
import { ACTIVITY_POLL_INTERVAL_MS, ACTIVITY_TTL_MS, RunActivityPoller } from "./activity-poller";
import { parseActivityReadout, type ActivityReadout } from "./activity-read";

const NOW = Date.parse("2026-12-03T12:00:00.000Z");
const RUN: AgentRun = {
  id: "01940000-0000-7000-8000-000000000001",
  taskId: "01940000-0000-7000-8000-000000000002",
  t3ProjectId: "project",
  threadId: "thread",
  state: "working",
  startedAt: new Date(NOW).toISOString(),
  updatedAt: new Date(NOW).toISOString(),
};

function setup() {
  let now = NOW;
  let readout = parseActivityReadout({ thread: { status: "running", updatedAt: RUN.updatedAt } }, now);
  const events: RealtimeEvent[] = [];
  const read = vi.fn<(run: AgentRun, signal: AbortSignal) => Promise<ActivityReadout>>(() => Promise.resolve(readout));
  const poller = new RunActivityPoller({ read, now: () => now, publish: (event) => events.push(event) });
  poller.track(RUN);
  return {
    poller,
    events,
    read,
    advance: (delta: number) => {
      now += delta;
    },
    update: (next: ActivityReadout) => {
      readout = next;
    },
  };
}

describe("ephemeral T3 activity", () => {
  it("throttles broadcasts and flushes the newest action while preserving its start time", async () => {
    const fixture = setup();
    await fixture.poller.poll();
    fixture.advance(1_000);
    fixture.update(
      parseActivityReadout(
        {
          thread: { status: "running" },
          items: [
            {
              itemId: "edit",
              type: "file_change",
              updatedAt: new Date(NOW + 1_000).toISOString(),
            },
          ],
        },
        NOW + 1_000,
      ),
    );
    await fixture.poller.poll();
    expect(fixture.events).toHaveLength(1);
    fixture.advance(ACTIVITY_POLL_INTERVAL_MS - 1_000);
    await fixture.poller.poll();
    expect(fixture.events).toHaveLength(2);
    expect(fixture.events[1]).toMatchObject({
      activity: { kind: "edit", startedAt: new Date(NOW + 1_000).toISOString() },
    });
    fixture.advance(ACTIVITY_POLL_INTERVAL_MS);
    await fixture.poller.poll();
    expect(fixture.events[2]).toMatchObject({ activity: { startedAt: new Date(NOW + 1_000).toISOString() } });
  });

  it("cleans up ended runs and ignores old snapshots and late in-flight replies", async () => {
    const fixture = setup();
    let resolveRead: ((value: ActivityReadout) => void) | undefined;
    fixture.read.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRead = resolve;
        }),
    );
    const pending = fixture.poller.poll();
    fixture.poller.track({ ...RUN, state: "finished", updatedAt: new Date(NOW + 2_000).toISOString() });
    expect(fixture.read.mock.calls[0]?.[1].aborted).toBe(true);
    resolveRead?.(parseActivityReadout({ thread: { status: "running" } }, NOW));
    await pending;
    fixture.poller.track({ ...RUN, updatedAt: new Date(NOW + 1_000).toISOString() });
    expect(fixture.events).toEqual([{ type: "agent_run.activity", runId: RUN.id, taskId: RUN.taskId, activity: null }]);
    expect(fixture.poller.active).toBe(false);
    expect(fixture.poller.snapshots()).toEqual([]);
  });

  it("keeps completed turns alive until their awaited background command finishes", async () => {
    const fixture = setup();
    const payload = {
      thread: { status: "completed", updatedAt: RUN.updatedAt },
      pendingBackgroundTasks: ["command-1"],
    };
    fixture.advance(ACTIVITY_POLL_INTERVAL_MS);
    fixture.update(parseActivityReadout(payload, NOW + ACTIVITY_POLL_INTERVAL_MS));
    await fixture.poller.poll();
    expect(fixture.events[0]).toMatchObject({
      activity: {
        label: "running background command",
        lastEventAt: new Date(NOW + ACTIVITY_POLL_INTERVAL_MS).toISOString(),
      },
    });
    fixture.update(parseActivityReadout({ thread: { status: "completed" }, pendingBackgroundTasks: [] }, NOW));
    await fixture.poller.poll();
    expect(fixture.poller.active).toBe(false);
    expect(fixture.events.at(-1)).toMatchObject({ activity: null });
  });

  it("expires unreachable runs and aborts their outstanding requests", async () => {
    const fixture = setup();
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fixture.read.mockRejectedValue(new Error("host unavailable"));
    await fixture.poller.poll();
    expect(warning).toHaveBeenCalled();
    fixture.advance(ACTIVITY_TTL_MS);
    await fixture.poller.poll();
    expect(fixture.poller.active).toBe(false);
    expect(fixture.events.at(-1)).toMatchObject({ activity: null });
    warning.mockRestore();
  });

  it("allows a newer resumed run and keeps unrelated runs isolated", async () => {
    const fixture = setup();
    fixture.poller.track({ ...RUN, id: "other", taskId: "other-task" });
    fixture.poller.track({ ...RUN, state: "finished" });
    fixture.poller.track({ ...RUN, updatedAt: new Date(NOW + 1_000).toISOString() });
    await fixture.poller.poll();
    expect(
      fixture.poller
        .snapshots()
        .map((event) => event.runId)
        .sort(),
    ).toEqual([RUN.id, "other"].sort());
  });
});
