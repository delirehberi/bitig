import { InMemoryStorage, type Task } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskMentionsProvider } from "../../domain/task-mentions-context";
import * as t3Service from "../../services/t3";
import { TaskDetailPage } from "./TaskDetailPage";
import {
  FIFTEEN_MIN_AGO,
  FIVE_MIN_AGO,
  NOW,
  ONE_HOUR_AGO,
  PROJECT,
  makeRun,
  makeSession,
} from "./TaskRunActivityRow.fixtures";
import { mockMatchMedia } from "./TaskRunActivityRow.media";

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

  it("switches both header badge and chat activity row to possibly stuck after 10 min", () => {
    const run = makeRun(task.id, "working", { updatedAt: FIFTEEN_MIN_AGO });
    renderDetail({
      agentRun: run,
      activeSessions: [makeSession(run, "working", FIFTEEN_MIN_AGO)],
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
