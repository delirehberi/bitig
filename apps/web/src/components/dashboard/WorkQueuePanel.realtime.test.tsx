import { act, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_RUN_PROFILES, RunProfilesContext } from "../../domain/run-profiles";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { fetchWorkQueues, type WorkQueueEntryView, type WorkQueueView } from "../../services/work-queue";
import { WQ_LEVELS } from "./work-queue-fixtures";
import type * as WorkQueueService from "../../services/work-queue";
import { WorkQueuePanel } from "./WorkQueuePanel";

vi.mock("../../services/work-queue", async (importActual) => ({
  WorkQueueApiError: (await importActual<typeof WorkQueueService>()).WorkQueueApiError,
  fetchWorkQueues: vi.fn(),
  pauseWorkQueue: vi.fn(),
  resumeWorkQueue: vi.fn(),
  cancelWorkQueue: vi.fn(),
  skipWorkQueueItem: vi.fn(),
  retryWorkQueueItem: vi.fn(),
}));

const QUEUE_ID = "01940000-0000-7000-8000-00000000f001";
const LANE_BIT = "01940000-0000-7000-8000-0000000000b1";
const CREATED_AT = "2026-11-16T00:00:00.000Z";
const PROMPT = "Start BIT-1 to BIT-5";

function entry(id: string, overrides: Partial<WorkQueueEntryView> = {}): WorkQueueEntryView {
  return {
    id,
    queueId: QUEUE_ID,
    taskId: `task-${id}`,
    position: 0,
    lane: LANE_BIT,
    state: "waiting",
    waitingReason: null,
    resolvedSelection: null,
    umbrellaTaskId: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    taskCode: `BIT-${id}`,
    taskTitle: `Task ${id}`,
    ...overrides,
  };
}

function queue(overrides: Partial<WorkQueueView> = {}): WorkQueueView {
  return {
    id: QUEUE_ID,
    orgId: "01940000-0000-7000-8000-0000000000aa",
    createdBy: "Emre",
    prompt: PROMPT,
    state: "active",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    entries: [
      entry("1", { state: "running" }),
      entry("2", { state: "waiting", waitingReason: "Waiting for a free lane slot" }),
      entry("3", { state: "ready" }),
      entry("4", { state: "merged" }),
    ],
    ...overrides,
  };
}

function renderPanel() {
  return render(
    <RunProfilesContext.Provider value={{ ...EMPTY_RUN_PROFILES, levels: WQ_LEVELS }}>
      <WorkQueuePanel enabled={true} />
    </RunProfilesContext.Provider>,
  );
}

function itemRow(code: string): HTMLElement {
  const row = screen.getByRole("link", { name: code }).closest("li");
  if (!row) throw new Error(`no row for ${code}`);
  return row;
}

async function renderLoaded(queues: WorkQueueView[] = [queue()]) {
  vi.mocked(fetchWorkQueues).mockResolvedValue(queues);
  renderPanel();
  return await screen.findByRole("article", { name: PROMPT });
}

describe("WorkQueuePanel realtime updates", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("moves an item to its new state when an item update arrives", async () => {
    await renderLoaded();
    const realtimeEntry = {
      id: entry("2").id,
      queueId: QUEUE_ID,
      taskId: "task-2",
      position: 0,
      lane: LANE_BIT,
      state: "running" as const,
      waitingReason: null,
      resolvedSelection: null,
      umbrellaTaskId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    };
    act(() => {
      dispatchRealtimeEvent({ type: "work_queue_item.updated", entry: realtimeEntry });
    });
    expect(within(itemRow("BIT-2")).getByText("Running")).toBeTruthy();
    expect(within(itemRow("BIT-2")).getByRole("link", { name: "BIT-2" })).toBeTruthy();
    expect(screen.getByRole("list", { name: "Lane progress" })).toHaveTextContent(
      "BIT: 2 running, 1 waiting, 1 merged",
    );
  });

  it("updates the queue's state when a queue update arrives", async () => {
    await renderLoaded();
    act(() => {
      dispatchRealtimeEvent({
        type: "work_queue.updated",
        queue: {
          id: QUEUE_ID,
          orgId: "01940000-0000-7000-8000-0000000000aa",
          createdBy: "Emre",
          prompt: PROMPT,
          state: "paused",
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        },
      });
    });
    expect(await screen.findByRole("button", { name: "Resume" })).toBeTruthy();
    expect(screen.getByText("Paused")).toBeTruthy();
  });

  it("drops a queue from the list when it closes", async () => {
    await renderLoaded();
    act(() => {
      dispatchRealtimeEvent({
        type: "work_queue.updated",
        queue: {
          id: QUEUE_ID,
          orgId: "01940000-0000-7000-8000-0000000000aa",
          createdBy: "Emre",
          prompt: PROMPT,
          state: "done",
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        },
      });
    });
    expect(await screen.findByText(/No open work queues/)).toBeTruthy();
  });

  it("reloads the list when an update refers to a queue it does not have", async () => {
    await renderLoaded();
    vi.mocked(fetchWorkQueues).mockResolvedValue([queue({ id: "other", prompt: "Other queue" })]);
    act(() => {
      dispatchRealtimeEvent({
        type: "work_queue_item.updated",
        entry: {
          id: "e-x",
          queueId: "unknown-queue",
          taskId: "task-x",
          position: 0,
          lane: LANE_BIT,
          state: "waiting",
          waitingReason: null,
          resolvedSelection: null,
          umbrellaTaskId: null,
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        },
      });
    });
    expect(await screen.findByRole("heading", { name: "Other queue" })).toBeTruthy();
    expect(fetchWorkQueues).toHaveBeenCalledTimes(2);
  });

  it("ignores updates for other event types", async () => {
    await renderLoaded();
    act(() => {
      dispatchRealtimeEvent({
        type: "project.updated",
        project: {
          id: LANE_BIT,
          name: "Bitig",
          key: "BIT",
          description: "",
          kind: "open_source",
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        },
      });
    });
    expect(fetchWorkQueues).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("article", { name: PROMPT })).toBeTruthy();
  });

  it("reloads after a failed load once a realtime change arrives", async () => {
    vi.mocked(fetchWorkQueues).mockRejectedValueOnce(new Error("Could not load the work queues"));
    renderPanel();
    expect(await screen.findByRole("alert")).toBeTruthy();
    vi.mocked(fetchWorkQueues).mockResolvedValue([queue()]);
    act(() => {
      dispatchRealtimeEvent({
        type: "work_queue.updated",
        queue: {
          id: "unknown",
          orgId: "o",
          createdBy: "x",
          prompt: "p",
          state: "active",
          createdAt: CREATED_AT,
          updatedAt: CREATED_AT,
        },
      });
    });
    await waitFor(() => {
      expect(screen.getByRole("article", { name: PROMPT })).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
