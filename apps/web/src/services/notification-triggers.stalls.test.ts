import type { Task, WorkStall } from "@bitig/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeNotification, MemoryStorage, notifyTask } from "../test/notification-fixtures";
import { NotificationTracker, type TriggerLabels } from "./notification-triggers";
import { showServiceWorkerNotification } from "./notifications";

const TASK_1 = notifyTask(1, { title: "Ship stalled UI" });

const LABELS: TriggerLabels = {
  forTask: (task: Task) => ({ ref: `BIT-${String(task.number)}`, title: task.title }),
  forTaskId: (taskId) => (taskId === TASK_1.id ? { ref: "BIT-1", title: TASK_1.title } : undefined),
};

function makeStall(overrides: Partial<WorkStall> = {}): WorkStall {
  return {
    id: "01940000-0000-7000-8000-00000000a001",
    subject: "task",
    subjectId: TASK_1.id,
    taskId: TASK_1.id,
    queueId: null,
    queueEntryId: null,
    code: "run_silent",
    reason: "Agent has been silent for 20 minutes.",
    since: "2026-12-14T01:00:00.000Z",
    detectedAt: "2026-12-14T01:20:00.000Z",
    updatedAt: "2026-12-14T01:20:00.000Z",
    clearedAt: null,
    ...overrides,
  };
}

describe("NotificationTracker work stalls (#BIT-457)", () => {
  it("notifies once when a task stall opens with task code, reason, and task link", () => {
    const tracker = new NotificationTracker();
    const stall = makeStall();

    expect(tracker.handleEvent({ type: "work_stall.updated", stall }, LABELS)).toEqual([
      {
        tag: `bitig:stall:${stall.id}`,
        trigger: "workStalled",
        title: "BIT-1 stalled · Ship stalled UI",
        body: "Agent has been silent for 20 minutes.",
        taskRef: "BIT-1",
        href: "/tasks/BIT-1",
      },
    ]);

    // Refreshes on later cron ticks with the same stall id stay silent.
    expect(
      tracker.handleEvent(
        { type: "work_stall.updated", stall: { ...stall, updatedAt: "2026-12-14T01:30:00.000Z" } },
        LABELS,
      ),
    ).toEqual([]);
  });

  it("stays silent for already-open stalls loaded on startup, refreshed stalls, and cleared stalls", () => {
    const tracker = new NotificationTracker();
    const loaded = makeStall();
    tracker.observeWorkStalls([loaded]);

    expect(tracker.handleEvent({ type: "work_stall.updated", stall: loaded }, LABELS)).toEqual([]);

    const refreshed = makeStall({
      id: "01940000-0000-7000-8000-00000000a002",
      updatedAt: "2026-12-14T01:40:00.000Z",
    });
    expect(tracker.handleEvent({ type: "work_stall.updated", stall: refreshed }, LABELS)).toEqual([]);

    const cleared = makeStall({
      id: "01940000-0000-7000-8000-00000000a003",
      clearedAt: "2026-12-14T01:45:00.000Z",
    });
    expect(tracker.handleEvent({ type: "work_stall.updated", stall: cleared }, LABELS)).toEqual([]);
  });

  it("notifies for a queue-level stall with a link to /queue", () => {
    const tracker = new NotificationTracker();
    const queueStall = makeStall({
      id: "01940000-0000-7000-8000-00000000a004",
      subject: "queue",
      subjectId: "01940000-0000-7000-8000-00000000f001",
      taskId: null,
      queueId: "01940000-0000-7000-8000-00000000f001",
      code: "queue_no_progress",
      reason: "Queue made no progress for 30 minutes.",
    });

    expect(tracker.handleEvent({ type: "work_stall.updated", stall: queueStall }, LABELS)).toEqual([
      {
        tag: `bitig:stall:${queueStall.id}`,
        trigger: "workStalled",
        title: "Queue stalled",
        body: "Queue made no progress for 30 minutes.",
        taskRef: "",
        href: "/queue",
      },
    ]);
  });

  it("respects a task's silent notification level", () => {
    const tracker = new NotificationTracker();
    const silentLabels: TriggerLabels = { ...LABELS, levelForTask: () => "silent" };
    expect(tracker.handleEvent({ type: "work_stall.updated", stall: makeStall() }, silentLabels)).toEqual([]);
  });
});

describe("mobile Service Worker notification fallback (#BIT-457)", () => {
  beforeEach(() => {
    MemoryStorage.install();
    FakeNotification.install("granted");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("registers /notification-sw.js and calls registration.showNotification with data.url", async () => {
    const showNotification = vi.fn().mockResolvedValue(undefined);
    const register = vi.fn().mockResolvedValue({ showNotification });
    const getRegistration = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { getRegistration, register },
    });

    const delivered = await showServiceWorkerNotification({
      tag: "bitig:stall:1",
      trigger: "workStalled",
      title: "BIT-1 stalled · Ship stalled UI",
      body: "Agent has been silent for 20 minutes.",
      taskRef: "BIT-1",
      href: "/tasks/BIT-1",
    });

    expect(delivered).toBe(true);
    expect(register).toHaveBeenCalledWith("/notification-sw.js");
    expect(showNotification).toHaveBeenCalledWith("BIT-1 stalled · Ship stalled UI", {
      body: "Agent has been silent for 20 minutes.",
      tag: "bitig:stall:1",
      icon: "/favicon.svg",
      badge: "/favicon.svg",
      data: { url: "/tasks/BIT-1" },
    });
  });
});
