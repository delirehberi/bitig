import {
  InMemoryStorage,
  type AgentRun,
  type AgentRunState,
  type Project,
  type T3ProjectActiveSession,
  type Task,
} from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskMentionsProvider } from "../../domain/task-mentions-context";
import * as t3Service from "../../services/t3";
import { TaskBoard } from "./TaskBoard";
import { TaskCard } from "./TaskCard";
import { TaskDetailPage } from "./TaskDetailPage";
import { TaskList } from "./TaskList";
import { TaskRunActivityRow } from "./TaskRunActivityRow";
import { POSSIBLY_STUCK_AFTER_MS } from "./task-run-liveness";
import { REDUCED_MOTION_QUERY } from "./usePrefersReducedMotion";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const FIVE_MIN_AGO = new Date(NOW.getTime() - 5 * 60_000).toISOString();
const THIRTY_FIVE_MIN_AGO = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS - 5 * 60_000).toISOString();
const ONE_HOUR_AGO = new Date(NOW.getTime() - 60 * 60_000).toISOString();

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  key: "BIT",
  description: "",
  kind: "paid",
  createdAt: ONE_HOUR_AGO,
  updatedAt: ONE_HOUR_AGO,
};

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: "01940000-0000-7000-8000-000000000021",
    projectId: PROJECT.id,
    title: "Live activity indicator",
    description: "Show when the agent is working",
    status: "in_progress",
    number: 253,
    isPublic: false,
    createdAt: ONE_HOUR_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}

function makeRun(taskId: string, state: AgentRunState, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000099",
    taskId,
    t3ProjectId: "t3-proj",
    threadId: "thread-253",
    state,
    model: "claude-opus-5-5",
    providerInstanceId: "claudeAgent",
    link: "https://t3.example.test/threads/thread-253",
    startedAt: ONE_HOUR_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}

function makeSession(
  run: AgentRun,
  state: T3ProjectActiveSession["state"],
  updatedAt: string,
): T3ProjectActiveSession {
  return {
    threadId: run.threadId,
    projectId: PROJECT.id,
    t3ProjectId: run.t3ProjectId,
    state,
    taskId: run.taskId,
    updatedAt,
  };
}

const ORIGINAL_MATCH_MEDIA_DESCRIPTOR = Object.getOwnPropertyDescriptor(window, "matchMedia");

function restoreMatchMedia(): void {
  if (ORIGINAL_MATCH_MEDIA_DESCRIPTOR) {
    Object.defineProperty(window, "matchMedia", ORIGINAL_MATCH_MEDIA_DESCRIPTOR);
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
}

function createMediaQueryList(
  query: string,
  getMatches: () => boolean,
  listeners: Set<(event: MediaQueryListEvent) => void>,
): MediaQueryList {
  return {
    get matches() {
      return getMatches();
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      if (typeof listener === "function") {
        listeners.add(listener);
      }
    },
    removeEventListener: (_type: string, listener: EventListenerOrEventListenerObject) => {
      if (typeof listener === "function") {
        listeners.delete(listener);
      }
    },
    addListener: vi.fn(),
    removeListener: vi.fn(),
    dispatchEvent: vi.fn(() => true),
  };
}

function mockMatchMedia(initialMatches: boolean) {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();
  const reducedMql = createMediaQueryList(REDUCED_MOTION_QUERY, () => matches, listeners);

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => {
      if (query === REDUCED_MOTION_QUERY) return reducedMql;
      return createMediaQueryList(query, () => false, new Set());
    }),
  });

  return {
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: REDUCED_MOTION_QUERY } as MediaQueryListEvent;
      for (const listener of listeners) listener(event);
    },
    restore: restoreMatchMedia,
  };
}

describe("TaskRunActivityRow", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    restoreMatchMedia();
  });

  it("renders an animated status row while working with agent name, model, and last activity age", () => {
    mockMatchMedia(false);
    const task = makeTask();
    render(
      <TaskRunActivityRow
        run={makeRun(task.id, "working")}
        agentName="Claude"
        lastActivityAt={FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("aria-live", "polite");
    expect(row).toHaveAttribute("data-state", "working");
    expect(row).toHaveAttribute("data-stuck", "false");
    expect(row).toHaveAttribute("data-motion", "animated");
    expect(row).toHaveTextContent("Claude is working…");
    expect(screen.getByTestId("task-run-activity-model")).toHaveTextContent("claude-opus-5-5");
    expect(row).toHaveTextContent("last activity");
    expect(row).toHaveTextContent("5 minutes ago");

    const dots = screen.getAllByTestId("task-run-activity-dot");
    expect(dots).toHaveLength(3);
    for (const dot of dots) {
      expect(dot.className).toContain("bitig-typing-dot");
    }
  });

  it("renders queued and waiting_subagent states with child task code", () => {
    mockMatchMedia(false);
    const task = makeTask();
    const { rerender } = render(
      <TaskRunActivityRow
        run={makeRun(task.id, "queued")}
        agentName="Claude"
        lastActivityAt={FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent("Claude is starting…");
    expect(screen.getByRole("status")).toHaveAttribute("data-motion", "animated");

    rerender(
      <TaskRunActivityRow
        run={makeRun(task.id, "waiting_subagent", { updatedAt: THIRTY_FIVE_MIN_AGO })}
        agentName="Claude"
        waitingForCode="BIT-254"
        lastActivityAt={THIRTY_FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    const waitingRow = screen.getByRole("status");
    expect(waitingRow).toHaveTextContent("waiting for child task BIT-254…");
    expect(waitingRow).toHaveAttribute("data-stuck", "false");
    expect(waitingRow).toHaveAttribute("data-motion", "animated");
  });

  it("uses a static fallback when prefers-reduced-motion is enabled and updates on media changes", () => {
    const media = mockMatchMedia(true);
    const task = makeTask();
    render(
      <TaskRunActivityRow
        run={makeRun(task.id, "working")}
        agentName="Claude"
        lastActivityAt={FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("data-motion", "static");
    for (const dot of screen.getAllByTestId("task-run-activity-dot")) {
      expect(dot.className).not.toContain("bitig-typing-dot");
    }

    act(() => {
      media.setMatches(false);
    });
    expect(screen.getByRole("status")).toHaveAttribute("data-motion", "animated");
    media.restore();
  });

  it("switches to a static possibly stuck warning after 30 minutes of silence on a working run", () => {
    mockMatchMedia(false);
    const task = makeTask();
    render(
      <TaskRunActivityRow
        run={makeRun(task.id, "working", { updatedAt: THIRTY_FIVE_MIN_AGO })}
        agentName="Claude"
        lastActivityAt={THIRTY_FIVE_MIN_AGO}
        now={NOW}
      />,
    );

    const row = screen.getByRole("status");
    expect(row).toHaveAttribute("data-stuck", "true");
    expect(row).toHaveAttribute("data-motion", "static");
    expect(row).toHaveTextContent("Claude is possibly stuck");
    expect(row).toHaveTextContent("35 minutes ago");
    expect(screen.queryByTestId("task-run-activity-dot")).not.toBeInTheDocument();
  });

  it.each<AgentRunState | null>(["waiting_for_approval", "finished", "failed", "stopped", "offline", null])(
    "renders nothing when run state is %s",
    (state) => {
      const task = makeTask();
      const { container } = render(
        <TaskRunActivityRow
          run={state === null ? null : makeRun(task.id, state)}
          agentName="Claude"
          lastActivityAt={FIVE_MIN_AGO}
          now={NOW}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    },
  );
});

describe("TaskCard, TaskBoard, and TaskList run badges", () => {
  const cardHandlers = {
    onView: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onComplete: vi.fn(),
    onStatusChange: vi.fn(),
  };

  it("shows working, possibly stuck, waiting for you, failed, and stopped badges with live thread age on TaskCard", () => {
    const task = makeTask();
    const { rerender } = render(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "working", { updatedAt: ONE_HOUR_AGO })}
        threadUpdatedAt={FIVE_MIN_AGO}
        now={NOW}
        {...cardHandlers}
      />,
    );

    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "working");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("working");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");

    rerender(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "working", { updatedAt: THIRTY_FIVE_MIN_AGO })}
        threadUpdatedAt={THIRTY_FIVE_MIN_AGO}
        now={NOW}
        {...cardHandlers}
      />,
    );
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "possibly_stuck");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("35 minutes ago");

    for (const [state, kind, label] of [
      ["waiting_for_approval", "waiting_for_you", "waiting for you"],
      ["failed", "failed", "failed"],
      ["stopped", "stopped", "stopped"],
    ] as const) {
      rerender(
        <TaskCard
          task={task}
          projects={[PROJECT]}
          agentRun={makeRun(task.id, state, { updatedAt: FIVE_MIN_AGO })}
          now={NOW}
          {...cardHandlers}
        />,
      );
      expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", kind);
      expect(screen.getByTestId("task-run-badge")).toHaveTextContent(label);
    }

    rerender(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "finished", { updatedAt: FIVE_MIN_AGO })}
        now={NOW}
        {...cardHandlers}
      />,
    );
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "turn_ended");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("turn ended");

    rerender(
      <TaskCard
        task={task}
        projects={[PROJECT]}
        agentRun={makeRun(task.id, "offline")}
        now={NOW}
        {...cardHandlers}
      />,
    );
    expect(screen.queryByTestId("task-run-badge")).not.toBeInTheDocument();
  });

  it("wires activeSessions thread updatedAt through TaskBoard and TaskList", () => {
    const workingTask = makeTask({ id: "01940000-0000-7000-8000-000000000031", title: "Active card" });
    const stuckTask = makeTask({ id: "01940000-0000-7000-8000-000000000032", title: "Stuck card", number: 254 });
    const workingRun = makeRun(workingTask.id, "working", {
      threadId: "thread-active",
      updatedAt: ONE_HOUR_AGO,
    });
    const stuckRun = makeRun(stuckTask.id, "working", {
      id: "01940000-0000-7000-8000-000000000098",
      threadId: "thread-stuck",
      updatedAt: THIRTY_FIVE_MIN_AGO,
    });
    const sessions = [
      makeSession(workingRun, "working", FIVE_MIN_AGO),
      makeSession(stuckRun, "working", THIRTY_FIVE_MIN_AGO),
    ];

    const { unmount } = render(
      <TaskBoard
        tasks={[workingTask, stuckTask]}
        projects={[PROJECT]}
        agentRuns={[workingRun, stuckRun]}
        activeSessions={sessions}
        now={NOW}
        onMove={vi.fn()}
        {...cardHandlers}
      />,
    );

    const activeCard = screen.getByText("Active card").closest("article");
    const stuckCard = screen.getByText("Stuck card").closest("article");
    if (!activeCard || !stuckCard) throw new Error("expected board cards");
    expect(within(activeCard).getByTestId("task-run-badge")).toHaveTextContent("working");
    expect(within(activeCard).getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");
    expect(within(stuckCard).getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
    expect(within(stuckCard).getByTestId("task-run-badge")).toHaveTextContent("35 minutes ago");

    unmount();

    render(
      <TaskList
        tasks={[workingTask, stuckTask]}
        projects={[PROJECT]}
        agentRuns={[workingRun, stuckRun]}
        activeSessions={sessions}
        now={NOW}
        {...cardHandlers}
      />,
    );

    const activeRow = screen.getByText("Active card").closest("tr");
    const stuckRow = screen.getByText("Stuck card").closest("tr");
    if (!activeRow || !stuckRow) throw new Error("expected list rows");
    expect(within(activeRow).getByTestId("task-run-badge")).toHaveTextContent("working");
    expect(within(activeRow).getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");
    expect(within(stuckRow).getByTestId("task-run-badge")).toHaveTextContent("possibly stuck");
    expect(within(stuckRow).getByTestId("task-run-badge")).toHaveTextContent("35 minutes ago");
  });
});

describe("TaskDetailPage live activity integration", () => {
  let storage: InMemoryStorage;
  let task: Task;

  beforeEach(async () => {
    vi.restoreAllMocks();
    mockMatchMedia(false);
    storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    task = await storage.saveTask({
      projectId: project.id,
      title: "Live activity detail view",
      description: "Verify timeline row and header badge",
      status: "in_progress",
    });

    vi.spyOn(t3Service, "fetchT3Connection").mockResolvedValue({ connected: true });
    vi.spyOn(t3Service, "fetchT3ProjectMappings").mockResolvedValue([]);
    vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({ run: null, pendingQuestions: [] });
    vi.spyOn(t3Service, "fetchT3Runs").mockResolvedValue({ runs: [] });
    vi.spyOn(t3Service, "fetchT3Capabilities").mockResolvedValue([]);
  });

  function renderDetail(overrides: Partial<React.ComponentProps<typeof TaskDetailPage>> = {}) {
    return render(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskMentionsProvider projects={[PROJECT]} tasks={[task]}>
          <TaskDetailPage
            task={task}
            projects={[{ ...PROJECT, id: task.projectId }]}
            storage={storage}
            now={NOW}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            onComplete={vi.fn()}
            onStatusChange={vi.fn()}
            {...overrides}
          />
        </TaskMentionsProvider>
      </FeatureFlagsProvider>,
    );
  }

  it("shows the chat activity indicator in the timeline and working badge in the header using live thread updatedAt", () => {
    const run = makeRun(task.id, "working", { updatedAt: ONE_HOUR_AGO });
    renderDetail({
      agentRun: run,
      activeSessions: [makeSession(run, "working", FIVE_MIN_AGO)],
    });

    const headerBadge = screen.getByTestId("task-run-badge");
    expect(headerBadge).toHaveAttribute("data-kind", "working");
    expect(headerBadge).toHaveTextContent("5 minutes ago");

    const thread = screen.getByTestId("task-thread");
    const activity = within(thread).getByTestId("task-run-activity");
    expect(activity).toHaveAttribute("role", "status");
    expect(activity).toHaveAttribute("data-motion", "animated");
    expect(activity).toHaveTextContent("Claude is working…");
    expect(activity).toHaveTextContent("5 minutes ago");
  });

  it("shows waiting for child task code when waiting_subagent", () => {
    const childId = "01940000-0000-7000-8000-000000000077";
    const run = makeRun(task.id, "waiting_subagent", { waitingForTaskId: childId });
    renderDetail({
      agentRun: run,
      hierarchy: {
        parent: null,
        children: [{ id: childId, code: "BIT-254", title: "Child task", status: "in_progress" }],
      },
    });

    const activity = screen.getByTestId("task-run-activity");
    expect(activity).toHaveTextContent("waiting for child task BIT-254…");
  });

  it("switches both header badge and chat activity row to possibly stuck after 30 min", () => {
    const run = makeRun(task.id, "working", { updatedAt: THIRTY_FIVE_MIN_AGO });
    renderDetail({
      agentRun: run,
      activeSessions: [makeSession(run, "working", THIRTY_FIVE_MIN_AGO)],
    });

    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "possibly_stuck");
    const activity = screen.getByTestId("task-run-activity");
    expect(activity).toHaveAttribute("data-stuck", "true");
    expect(activity).toHaveAttribute("data-motion", "static");
    expect(activity).toHaveTextContent("possibly stuck");
  });

  it("hides the chat activity indicator when the run is finished, failed, stopped, or waiting_for_approval", () => {
    const finished = renderDetail({ agentRun: makeRun(task.id, "finished", { updatedAt: FIVE_MIN_AGO }) });
    expect(screen.queryByTestId("task-run-activity")).not.toBeInTheDocument();
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "turn_ended");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("turn ended");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");
    finished.unmount();

    const failed = renderDetail({ agentRun: makeRun(task.id, "failed", { updatedAt: FIVE_MIN_AGO }) });
    expect(screen.queryByTestId("task-run-activity")).not.toBeInTheDocument();
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "failed");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");
    failed.unmount();

    const stopped = renderDetail({ agentRun: makeRun(task.id, "stopped", { updatedAt: FIVE_MIN_AGO }) });
    expect(screen.queryByTestId("task-run-activity")).not.toBeInTheDocument();
    expect(screen.getByTestId("task-run-badge")).toHaveAttribute("data-kind", "stopped");
    expect(screen.getByTestId("task-run-badge")).toHaveTextContent("5 minutes ago");
    stopped.unmount();

    const waiting = renderDetail({
      agentRun: makeRun(task.id, "waiting_for_approval", { updatedAt: FIVE_MIN_AGO }),
    });
    expect(screen.queryByTestId("task-run-activity")).not.toBeInTheDocument();
    expect(screen.getByTestId("task-waiting-chip")).toHaveTextContent("Claude is waiting for you");
    expect(screen.getByTestId("task-waiting-chip")).toHaveTextContent("5 minutes ago");
    waiting.unmount();
  });
});
