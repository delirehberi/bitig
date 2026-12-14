import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EMPTY_RUN_PROFILES, RunProfilesContext } from "../../domain/run-profiles";
import { WorkStallsProvider } from "../../domain/WorkStallsProvider";
import type { WorkStallsState } from "../../hooks/useWorkStalls";
import { fetchWorkQueues, type WorkQueueEntryView, type WorkQueueView } from "../../services/work-queue";
import type * as WorkQueueService from "../../services/work-queue";
import type { WorkStallView } from "../../services/work-stalls";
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

const QUEUE_ID = "01940000-0000-7000-8000-00000000f001";
const LANE_BIT = "01940000-0000-7000-8000-0000000000b1";
const CREATED_AT = "2026-12-14T00:00:00.000Z";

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

function makeStall(overrides: Partial<WorkStallView> = {}): WorkStallView {
  return {
    id: "01940000-0000-7000-8000-00000000a001",
    subject: "queue_entry",
    subjectId: "entry-1",
    taskId: "task-1",
    queueId: QUEUE_ID,
    queueEntryId: "entry-1",
    code: "queue_entry_failed",
    reason: "Could not start the task on the connected host.",
    since: CREATED_AT,
    detectedAt: CREATED_AT,
    updatedAt: CREATED_AT,
    clearedAt: null,
    actions: ["restart", "skip", "remove"],
    taskCode: "BIT-1",
    taskTitle: "Task 1",
    ...overrides,
  };
}

function makeQueue(): WorkQueueView {
  return {
    id: QUEUE_ID,
    orgId: "01940000-0000-7000-8000-0000000000aa",
    createdBy: "Emre",
    prompt: "Run BIT-1 and BIT-2",
    state: "active",
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    entries: [
      entry("1", {
        id: "entry-1",
        state: "waiting",
        waitingReason:
          "Launch failed: t3: parentTaskId: Umbrella task BIT-454 has not reported its git metadata via report_t3_git_metadata yet.",
      }),
      entry("2", { id: "entry-2", state: "running", position: 1 }),
    ],
  };
}

function makeState(
  stalls: readonly WorkStallView[],
  actOnStall = vi.fn().mockResolvedValue(undefined),
): WorkStallsState {
  return {
    stalls,
    waitingReasonByTaskId: new Map(),
    isLoading: false,
    busyStallId: null,
    actionError: null,
    actOnStall,
    clearActionError: vi.fn(),
    refresh: vi.fn().mockResolvedValue(undefined),
  };
}

function renderWithStalls(stalls: readonly WorkStallView[], actOnStall = vi.fn().mockResolvedValue(undefined)) {
  return render(
    <RunProfilesContext.Provider value={{ ...EMPTY_RUN_PROFILES, levels: WQ_LEVELS }}>
      <WorkStallsProvider value={makeState(stalls, actOnStall)}>
        <WorkQueuePanel enabled />
      </WorkStallsProvider>
    </RunProfilesContext.Provider>,
  );
}

describe("WorkQueuePanel stalled work and plain waitingReason (#BIT-457)", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(fetchWorkQueues).mockResolvedValue([makeQueue()]);
  });

  it("rewrites raw t3 waitingReason in plain words, shows Stalled badge/actions, and filters stalled entries", async () => {
    const user = userEvent.setup();
    const actOnStall = vi.fn().mockResolvedValue(undefined);
    const stall = makeStall();

    renderWithStalls([stall], actOnStall);

    const card = await screen.findByRole("article", { name: "Run BIT-1 and BIT-2" });
    expect(within(card).queryByText(/parentTaskId/)).not.toBeInTheDocument();
    expect(within(card).getByText("Waiting for BIT-454 to report its git branch and commit")).toBeInTheDocument();
    expect(within(card).getByText("Could not start the task on the connected host.")).toBeInTheDocument();
    expect(within(card).getByText("Stalled")).toBeInTheDocument();

    // Person action buttons invoke actOnStall.
    await user.click(within(card).getByRole("button", { name: "Restart" }));
    expect(actOnStall).toHaveBeenCalledWith(stall.id, "restart");

    // Stalled filter narrows visible entries to only the stalled item.
    const filter = screen.getByRole("button", { name: "Stalled (1)" });
    await user.click(filter);
    expect(filter).toHaveAttribute("aria-pressed", "true");
    expect(within(card).getByRole("link", { name: "BIT-1" })).toBeInTheDocument();
    expect(within(card).queryByRole("link", { name: "BIT-2" })).not.toBeInTheDocument();
  });

  it("clears the Stalled badge and actions when the stall clears", async () => {
    const stall = makeStall();
    const { rerender } = renderWithStalls([stall]);

    const card = await screen.findByRole("article", { name: "Run BIT-1 and BIT-2" });
    expect(within(card).getByText("Stalled")).toBeInTheDocument();

    rerender(
      <RunProfilesContext.Provider value={{ ...EMPTY_RUN_PROFILES, levels: WQ_LEVELS }}>
        <WorkStallsProvider value={makeState([])}>
          <WorkQueuePanel enabled />
        </WorkStallsProvider>
      </RunProfilesContext.Provider>,
    );

    expect(within(card).queryByText("Stalled")).not.toBeInTheDocument();
    expect(within(card).queryByText("Could not start the task on the connected host.")).not.toBeInTheDocument();
  });
});
