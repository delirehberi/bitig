import {
  InMemoryStorage,
  type AgentRun,
  type AgentRunChild,
} from "@bitig/core";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskMentionsProvider } from "../../domain/task-mentions-context";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import * as t3Service from "../../services/t3";
import { TaskBoard } from "./TaskBoard";
import { TaskDetailModal } from "./TaskDetailModal";
import { TaskDetailPage } from "./TaskDetailPage";
import { TaskList } from "./TaskList";
import { UmbrellaChildrenPanel } from "./UmbrellaChildrenPanel";
import {
  CHILD_189,
  CHILD_190,
  CHILD_191,
  CHILD_192,
  CHILD_193,
  PROJECT,
  TIMESTAMP,
  UMBRELLA,
  makeChildrenStatus,
} from "./UmbrellaChildrenPanel.fixtures";

describe("UmbrellaChildrenPanel umbrella integration (#BIT-191)", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/tasks");
    vi.restoreAllMocks();
  });
  it("reloads on task_run_profile.updated and shows the next run's level and model beside the last run's model", async () => {
    const base = makeChildrenStatus();
    const withNextRun = (nextRunLevelLabel: string, nextRunModel: string) =>
      makeChildrenStatus({
        children: base.children.map((child) =>
          child.taskId === CHILD_190.id
            ? {
                ...child,
                runState: "finished",
                levelLabel: "Cheap",
                model: "gpt-5.4-mini",
                nextRunLevelLabel,
                nextRunModel,
              }
            : child,
        ),
      });
    const fetchSpy = vi
      .spyOn(t3Service, "fetchUmbrellaChildren")
      .mockResolvedValueOnce(withNextRun("Cheap", "gpt-5.4-mini"))
      .mockResolvedValue(withNextRun("High", "claude-opus-4-7"));

    render(<UmbrellaChildrenPanel task={UMBRELLA} />);
    const panel = await screen.findByTestId("umbrella-children-panel");
    const row190 = within(panel).getByTestId("umbrella-child-row-BIT-190");
    expect(within(row190).getByText("last run")).toBeInTheDocument();
    expect(within(row190).getByText("Cheap · gpt-5.4-mini")).toBeInTheDocument();

    act(() => {
      dispatchRealtimeEvent({ type: "task_run_profile.updated", taskId: CHILD_190.id });
    });

    await waitFor(() => {
      expect(within(row190).getByText("High · claude-opus-4-7")).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("renders inside TaskDetailModal and TaskDetailPage for umbrella tasks", async () => {
    const storage = new InMemoryStorage();
    vi.spyOn(t3Service, "fetchT3Connection").mockResolvedValue({ connected: true });
    vi.spyOn(t3Service, "fetchT3ProjectMappings").mockResolvedValue([]);
    vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({ run: null, pendingQuestions: [] });
    vi.spyOn(t3Service, "fetchT3Runs").mockResolvedValue({ runs: [] });
    vi.spyOn(t3Service, "fetchT3Capabilities").mockResolvedValue([]);
    vi.spyOn(t3Service, "fetchUmbrellaChildren").mockResolvedValue(makeChildrenStatus());

    const { unmount } = render(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskMentionsProvider projects={[PROJECT]} tasks={[UMBRELLA, CHILD_189]}>
          <TaskDetailModal
            task={UMBRELLA}
            projects={[PROJECT]}
            storage={storage}
            isUmbrella
            onClose={vi.fn()}
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            onComplete={vi.fn()}
          />
        </TaskMentionsProvider>
      </FeatureFlagsProvider>,
    );

    expect(await screen.findByTestId("umbrella-children-panel")).toBeInTheDocument();
    unmount();

    render(
      <FeatureFlagsProvider mode="cloudflare">
        <TaskMentionsProvider projects={[PROJECT]} tasks={[UMBRELLA, CHILD_189]}>
          <TaskDetailPage
            task={UMBRELLA}
            projects={[PROJECT]}
            storage={storage}
            isUmbrella
            onEdit={vi.fn()}
            onDelete={vi.fn()}
            onComplete={vi.fn()}
            onStatusChange={vi.fn()}
          />
        </TaskMentionsProvider>
      </FeatureFlagsProvider>,
    );

    expect(await screen.findByTestId("umbrella-children-panel")).toBeInTheDocument();
  });

  it("shows '2 of 5 running, 1 merged' on umbrella cards in TaskBoard and TaskList without false badges on leaf tasks", () => {
    const tasks = [
      UMBRELLA,
      { ...CHILD_189, parentId: UMBRELLA.id },
      { ...CHILD_190, parentId: UMBRELLA.id },
      { ...CHILD_191, parentId: UMBRELLA.id },
      { ...CHILD_192, parentId: UMBRELLA.id },
      { ...CHILD_193, parentId: UMBRELLA.id },
    ];
    const agentRuns: AgentRun[] = [
      {
        id: "01940000-0000-7000-8000-000000009190",
        taskId: CHILD_190.id,
        parentTaskId: UMBRELLA.id,
        t3ProjectId: "t3-proj",
        threadId: "thread-190",
        state: "working",
        startedAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      },
      {
        id: "01940000-0000-7000-8000-000000009191",
        taskId: CHILD_191.id,
        parentTaskId: UMBRELLA.id,
        t3ProjectId: "t3-proj",
        threadId: "thread-191",
        state: "working",
        startedAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      },
    ];
    const umbrellaChildren: AgentRunChild[] = [
      {
        parentTaskId: UMBRELLA.id,
        childTaskId: CHILD_189.id,
        state: "done",
        mergedAt: TIMESTAMP,
        mergedSha: "2222222222222222222222222222222222222222",
        startedAt: TIMESTAMP,
        finishedAt: TIMESTAMP,
      },
      {
        parentTaskId: UMBRELLA.id,
        childTaskId: CHILD_190.id,
        state: "running",
        startedAt: TIMESTAMP,
      },
      {
        parentTaskId: UMBRELLA.id,
        childTaskId: CHILD_191.id,
        state: "running",
        startedAt: TIMESTAMP,
      },
    ];

    const { unmount } = render(
      <TaskMentionsProvider projects={[PROJECT]} tasks={tasks}>
        <TaskBoard
          tasks={tasks}
          projects={[PROJECT]}
          agentRuns={agentRuns}
          umbrellaChildren={umbrellaChildren}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onMove={vi.fn()}
        />
      </TaskMentionsProvider>,
    );

    const boardBadges = screen.getAllByTestId("umbrella-progress-badge");
    expect(boardBadges).toHaveLength(1);
    expect(boardBadges[0]).toHaveTextContent("2 of 5 running, 1 merged");
    unmount();

    render(
      <TaskMentionsProvider projects={[PROJECT]} tasks={tasks}>
        <TaskList
          tasks={tasks}
          projects={[PROJECT]}
          agentRuns={agentRuns}
          umbrellaChildren={umbrellaChildren}
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
        />
      </TaskMentionsProvider>,
    );

    const listBadges = screen.getAllByTestId("umbrella-progress-badge");
    expect(listBadges).toHaveLength(1);
    expect(listBadges[0]).toHaveTextContent("2 of 5 running, 1 merged");
  });

  it("does not infer umbrella badges from mentions or dependencies in explicit mode, but does in legacy mode (#BIT-195)", () => {
    const tasks = [UMBRELLA, CHILD_189, CHILD_190, CHILD_191, CHILD_192, CHILD_193];

    const { unmount } = render(
      <TaskMentionsProvider projects={[PROJECT]} tasks={tasks}>
        <TaskBoard
          tasks={tasks}
          projects={[PROJECT]}
          hierarchyMode="explicit"
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onMove={vi.fn()}
        />
      </TaskMentionsProvider>,
    );
    expect(screen.queryByTestId("umbrella-progress-badge")).not.toBeInTheDocument();
    unmount();

    render(
      <TaskMentionsProvider projects={[PROJECT]} tasks={tasks}>
        <TaskBoard
          tasks={tasks}
          projects={[PROJECT]}
          hierarchyMode="legacy"
          onView={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onComplete={vi.fn()}
          onStatusChange={vi.fn()}
          onMove={vi.fn()}
        />
      </TaskMentionsProvider>,
    );
    expect(screen.getByTestId("umbrella-progress-badge")).toHaveTextContent("0 of 5 running, 1 done");
  });
});
