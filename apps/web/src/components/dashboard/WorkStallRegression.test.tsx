import type { Project, Task, WorkStall } from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_RUN_PROFILES, RunProfilesContext } from "../../domain/run-profiles";
import { WorkStallsProvider } from "../../domain/WorkStallsProvider";
import { useNotificationDispatcher } from "../../hooks/useBrowserNotifications";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import type { WorkStallsState } from "../../hooks/useWorkStalls";
import { DEFAULT_NOTIFICATION_PREFERENCES, saveNotificationPreferences } from "../../services/notifications";
import { fetchWorkQueues, type WorkQueueView } from "../../services/work-queue";
import type * as WorkQueueService from "../../services/work-queue";
import type { WorkStallView } from "../../services/work-stalls";
import { FakeNotification, MemoryStorage } from "../../test/notification-fixtures";
import { renderOverview } from "../overview-test-helpers";
import { WQ_LEVELS } from "./work-queue-fixtures";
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

const OPENED_AT = "2026-12-14T01:00:00.000Z";
const QUEUE_ID = "01940000-0000-7000-8000-00000000f458";
const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000458",
  name: "Bitig",
  key: "BIT",
  description: "",
  kind: "paid",
  createdAt: OPENED_AT,
  updatedAt: OPENED_AT,
};

const UMBRELLA_TASK: Task = {
  id: "01940000-0000-7000-8000-000000001458",
  projectId: PROJECT.id,
  title: "Queue: BIT-1..BIT-2",
  description: "",
  status: "in_progress",
  number: 3,
  isPublic: false,
  createdAt: OPENED_AT,
  updatedAt: OPENED_AT,
};

const STALL_REASON =
  "BIT-3 finished its turn with children still waiting, but without clean Git metadata (branch, headSha, worktreePath, dirty: false), so no child can start.";

const UMBRELLA_STALL: WorkStall = {
  id: "01940000-0000-7000-8000-00000000a458",
  subject: "task",
  subjectId: UMBRELLA_TASK.id,
  taskId: UMBRELLA_TASK.id,
  queueId: QUEUE_ID,
  queueEntryId: null,
  code: "umbrella_missing_git",
  reason: STALL_REASON,
  since: OPENED_AT,
  detectedAt: OPENED_AT,
  updatedAt: OPENED_AT,
  clearedAt: null,
};

const UMBRELLA_STALL_VIEW: WorkStallView = {
  ...UMBRELLA_STALL,
  actions: ["restart", "skip"],
  taskCode: "BIT-3",
  taskTitle: UMBRELLA_TASK.title,
};

function makeQueue(): WorkQueueView {
  return {
    id: QUEUE_ID,
    orgId: "01940000-0000-7000-8000-0000000000aa",
    createdBy: "Emre",
    prompt: "Run BIT-1 and BIT-2",
    state: "active",
    createdAt: OPENED_AT,
    updatedAt: OPENED_AT,
    entries: [
      {
        id: "entry-1",
        queueId: QUEUE_ID,
        taskId: "task-1",
        position: 0,
        lane: PROJECT.id,
        state: "waiting",
        waitingReason: "Umbrella task BIT-3 has not reported its git metadata via report_t3_git_metadata yet.",
        resolvedSelection: null,
        umbrellaTaskId: UMBRELLA_TASK.id,
        createdAt: OPENED_AT,
        updatedAt: OPENED_AT,
        taskCode: "BIT-1",
        taskTitle: "First ready child",
      },
    ],
  };
}

function makeStallsState(stalls: readonly WorkStallView[]): WorkStallsState {
  return {
    stalls,
    waitingReasonByTaskId: new Map(),
    isLoading: false,
    busyStallId: null,
    actionError: null,
    actOnStall: vi.fn().mockResolvedValue(undefined),
    clearActionError: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
  };
}

function DispatcherHarness() {
  useNotificationDispatcher({ projects: [PROJECT], tasks: [UMBRELLA_TASK], workStalls: [] });
  return null;
}

describe("2026-12-11 stalled umbrella UI and push notification regressions (#BIT-458)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.history.replaceState(null, "", "/app");
    vi.mocked(fetchWorkQueues).mockResolvedValue([makeQueue()]);
    MemoryStorage.install();
    FakeNotification.install("granted");
    saveNotificationPreferences({ ...DEFAULT_NOTIFICATION_PREFERENCES, enabled: true });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows the umbrella_missing_git stall reason on Overview and rewrites raw waitingReason on WorkQueuePanel", async () => {
    const user = userEvent.setup();
    const onStallAction = vi.fn();

    renderOverview({
      projects: [PROJECT],
      tasks: [UMBRELLA_TASK],
      agentRuns: [],
      workStalls: [UMBRELLA_STALL_VIEW],
      onStallAction,
    });

    const summary = screen.getByRole("navigation", { name: "Status" });
    expect(within(summary).getByRole("link", { name: /Stalled\s*1/ })).toBeInTheDocument();
    const stalledGroup = screen.getByRole("region", { name: "Stalled" });
    expect(within(stalledGroup).getByText(STALL_REASON)).toBeInTheDocument();
    await user.click(within(stalledGroup).getByRole("button", { name: "Restart" }));
    expect(onStallAction).toHaveBeenCalledWith(UMBRELLA_STALL.id, "restart");

    render(
      <RunProfilesContext.Provider value={{ ...EMPTY_RUN_PROFILES, levels: WQ_LEVELS }}>
        <WorkStallsProvider value={makeStallsState([UMBRELLA_STALL_VIEW])}>
          <WorkQueuePanel enabled />
        </WorkStallsProvider>
      </RunProfilesContext.Provider>,
    );
    const card = await screen.findByRole("article", { name: "Run BIT-1 and BIT-2" });
    expect(within(card).queryByText(/report_t3_git_metadata/)).not.toBeInTheDocument();
    expect(within(card).getByText("Waiting for BIT-3 to report its git branch and commit")).toBeInTheDocument();
  });

  it("sends exactly one browser/push notification when umbrella_missing_git opens and stays quiet on refreshes", () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    render(<DispatcherHarness />);

    act(() => {
      dispatchRealtimeEvent({ type: "work_stall.updated", stall: UMBRELLA_STALL });
    });
    expect(FakeNotification.instances).toHaveLength(1);
    expect(FakeNotification.instances[0]?.title).toContain("BIT-3 stalled");
    expect(FakeNotification.instances[0]?.options).toMatchObject({
      body: STALL_REASON,
      tag: `bitig:stall:${UMBRELLA_STALL.id}`,
    });

    // Re-deliveries, cron refreshes (same stall id), and clears must not push again.
    act(() => {
      dispatchRealtimeEvent({ type: "work_stall.updated", stall: UMBRELLA_STALL });
      dispatchRealtimeEvent({
        type: "work_stall.updated",
        stall: { ...UMBRELLA_STALL, updatedAt: "2026-12-14T01:05:00.000Z" },
      });
      dispatchRealtimeEvent({
        type: "work_stall.updated",
        stall: { ...UMBRELLA_STALL, updatedAt: "2026-12-14T01:10:00.000Z", clearedAt: "2026-12-14T01:10:00.000Z" },
      });
    });
    expect(FakeNotification.instances).toHaveLength(1);
  });
});
