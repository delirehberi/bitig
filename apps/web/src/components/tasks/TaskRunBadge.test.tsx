import {
  InMemoryStorage,
  type AgentRun,
  type AgentRunState,
  type Project,
  type Task,
} from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskMentionsProvider } from "../../domain/task-mentions-context";
import * as t3Service from "../../services/t3";
import { TaskCard } from "./TaskCard";
import { TaskDetailPage } from "./TaskDetailPage";
import { describeRunFailover } from "./run-failover-labels";
import { TaskList } from "./TaskList";

const NOW = new Date("2026-11-30T12:00:00.000Z");
const FIVE_MIN_AGO = new Date(NOW.getTime() - 5 * 60_000).toISOString();
const TWENTY_MIN_AGO = new Date(NOW.getTime() - 20 * 60_000).toISOString();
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
    id: "01940000-0000-7000-8000-000000000252",
    projectId: PROJECT.id,
    title: "Show turn ended badge",
    description: "Distinguish a finished run on an open task",
    status: "in_progress",
    number: 252,
    isPublic: false,
    createdAt: ONE_HOUR_AGO,
    updatedAt: FIVE_MIN_AGO,
    ...overrides,
  };
}

function makeRun(taskId: string, state: AgentRunState, overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000952",
    taskId,
    t3ProjectId: "t3-proj",
    threadId: "thread-252",
    state,
    model: "claude-haiku-5-5",
    providerInstanceId: "claudeAgent",
    link: "https://t3.example.test/threads/thread-252",
    startedAt: ONE_HOUR_AGO,
    updatedAt: TWENTY_MIN_AGO,
    ...overrides,
  };
}

const cardHandlers = {
  onView: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onComplete: vi.fn(),
  onStatusChange: vi.fn(),
};

describe('TaskRunBadge "turn ended" state (BIT-252)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("TaskCard", () => {
    it("shows the turn ended badge with run.updatedAt and a T3 thread link when finished on an open in_progress task", () => {
      const task = makeTask({ updatedAt: FIVE_MIN_AGO });
      const run = makeRun(task.id, "finished", {
        updatedAt: TWENTY_MIN_AGO,
        link: "https://t3.example.test/threads/thread-252",
      });

      render(
        <TaskCard
          task={task}
          projects={[PROJECT]}
          agentRun={run}
          threadUpdatedAt={FIVE_MIN_AGO}
          now={NOW}
          {...cardHandlers}
        />,
      );

      const badge = screen.getByTestId("task-run-badge");
      expect(badge).toHaveAttribute("data-kind", "turn_ended");
      expect(badge).toHaveTextContent("turn ended");
      // Uses run.updatedAt (20 minutes ago), not the newer task.updatedAt / threadUpdatedAt (5 minutes ago).
      expect(badge).toHaveTextContent("20 minutes ago");
      expect(badge.querySelector("time")).toHaveAttribute("dateTime", TWENTY_MIN_AGO);

      const threadLink = within(badge).getByRole("link", { name: "Open T3 thread" });
      expect(threadLink).toHaveAttribute("href", "https://t3.example.test/threads/thread-252");
      expect(threadLink).toHaveAttribute("target", "_blank");
      expect(threadLink).toHaveAttribute("rel", "noopener noreferrer");
    });

    it("omits the thread link when run.link is missing or unsafe while still showing turn ended", () => {
      const task = makeTask();
      render(
        <TaskCard
          task={task}
          projects={[PROJECT]}
          agentRun={makeRun(task.id, "finished", { link: "javascript:alert(1)" })}
          now={NOW}
          {...cardHandlers}
        />,
      );

      const badge = screen.getByTestId("task-run-badge");
      expect(badge).toHaveAttribute("data-kind", "turn_ended");
      expect(badge).toHaveTextContent("turn ended");
      expect(within(badge).queryByRole("link")).not.toBeInTheDocument();
    });

    it("hides the turn ended badge when needsHuman is set", () => {
      const task = makeTask({ needsHuman: "Which color should we pick?" });
      render(
        <TaskCard
          task={task}
          projects={[PROJECT]}
          agentRun={makeRun(task.id, "finished")}
          now={NOW}
          {...cardHandlers}
        />,
      );

      expect(screen.queryByTestId("task-run-badge")).not.toBeInTheDocument();
    });

    it.each<Task["status"]>(["done", "todo", "archived"])(
      "hides the turn ended badge when the task status is %s",
      (status) => {
        const task = makeTask({ status });
        render(
          <TaskCard
            task={task}
            projects={[PROJECT]}
            agentRun={makeRun(task.id, "finished")}
            now={NOW}
            {...cardHandlers}
          />,
        );

        expect(screen.queryByTestId("task-run-badge")).not.toBeInTheDocument();
      },
    );

    it.each<AgentRunState>(["queued", "working", "waiting_subagent", "waiting_for_approval"])(
      "does not show turn ended when the run is still active (%s)",
      (state) => {
        const task = makeTask();
        render(
          <TaskCard
            task={task}
            projects={[PROJECT]}
            agentRun={makeRun(task.id, state, { updatedAt: FIVE_MIN_AGO })}
            now={NOW}
            {...cardHandlers}
          />,
        );

        const badge = screen.getByTestId("task-run-badge");
        expect(badge).not.toHaveAttribute("data-kind", "turn_ended");
        expect(badge).not.toHaveTextContent("turn ended");
        expect(within(badge).queryByRole("link")).not.toBeInTheDocument();
      },
    );

    it("renders failover, retrying, and paused-at-limit badges with local reset time (#BIT-301)", () => {
      const localNoon = new Date(2026, 10, 30, 12, 0, 0, 0);
      const localThreePm = new Date(2026, 10, 30, 15, 0, 0, 0);
      const task = makeTask();

      const { rerender } = render(
        <TaskCard
          task={task}
          projects={[PROJECT]}
          agentRun={makeRun(task.id, "working", {
            providerInstanceId: "codex",
            model: "gpt-5.4",
            updatedAt: new Date(localNoon.getTime() - 60_000).toISOString(),
            providerHistory: [
              {
                providerInstanceId: "claudeAgent",
                model: "claude-opus-4-7",
                startedAt: ONE_HOUR_AGO,
                leftAt: TWENTY_MIN_AGO,
                leftReason: "usage_limit",
              },
              {
                providerInstanceId: "codex",
                model: "gpt-5.4",
                startedAt: TWENTY_MIN_AGO,
              },
            ],
          })}
          now={localNoon}
          {...cardHandlers}
        />,
      );

      let badge = screen.getByTestId("task-run-badge");
      expect(badge).toHaveAttribute("data-kind", "failover_active");
      expect(badge).toHaveTextContent("On GPT Codex (Claude at limit)");

      rerender(
        <TaskCard
          task={task}
          projects={[PROJECT]}
          agentRun={makeRun(task.id, "limited", {
            resumeAt: localThreePm.toISOString(),
            providerHistory: [
              {
                providerInstanceId: "claudeAgent",
                model: "claude-opus-4-7",
                startedAt: ONE_HOUR_AGO,
                leftAt: TWENTY_MIN_AGO,
                leftReason: "usage_limit",
              },
            ],
          })}
          now={localNoon}
          {...cardHandlers}
        />,
      );

      badge = screen.getByTestId("task-run-badge");
      expect(badge).toHaveAttribute("data-kind", "paused_limit");
      expect(badge).toHaveTextContent("Paused until 15:00, all providers at limit");
      expect(badge).toHaveAttribute("title");
    });
  });

  describe("TaskList", () => {
    it("shows turn ended for finished open tasks and hides it for done or needsHuman tasks", () => {
      const openTask = makeTask({ id: "01940000-0000-7000-8000-000000000301", title: "Open finished" });
      const needsHumanTask = makeTask({
        id: "01940000-0000-7000-8000-000000000302",
        title: "Asking finished",
        number: 253,
        needsHuman: "Need approval",
      });
      const doneTask = makeTask({
        id: "01940000-0000-7000-8000-000000000303",
        title: "Done finished",
        number: 254,
        status: "done",
      });

      render(
        <TaskList
          tasks={[openTask, needsHumanTask, doneTask]}
          projects={[PROJECT]}
          agentRuns={[
            makeRun(openTask.id, "finished", {
              id: "01940000-0000-7000-8000-000000000901",
              link: "https://t3.example.test/threads/open",
            }),
            makeRun(needsHumanTask.id, "finished", { id: "01940000-0000-7000-8000-000000000902" }),
            makeRun(doneTask.id, "finished", { id: "01940000-0000-7000-8000-000000000903" }),
          ]}
          now={NOW}
          {...cardHandlers}
        />,
      );

      const openRow = screen.getByText("Open finished").closest("tr");
      const needsHumanRow = screen.getByText("Asking finished").closest("tr");
      const doneRow = screen.getByText("Done finished").closest("tr");
      if (!openRow || !needsHumanRow || !doneRow) throw new Error("expected task rows");

      const badge = within(openRow).getByTestId("task-run-badge");
      expect(badge).toHaveAttribute("data-kind", "turn_ended");
      expect(badge).toHaveTextContent("turn ended");
      expect(badge).toHaveTextContent("20 minutes ago");
      expect(within(badge).getByRole("link", { name: "Open T3 thread" })).toHaveAttribute(
        "href",
        "https://t3.example.test/threads/open",
      );

      expect(within(needsHumanRow).queryByTestId("task-run-badge")).not.toBeInTheDocument();
      expect(within(doneRow).queryByTestId("task-run-badge")).not.toBeInTheDocument();
    });
  });

  describe("TaskDetailPage header", () => {
    let storage: InMemoryStorage;
    let baseTask: Task;

    beforeEach(async () => {
      storage = new InMemoryStorage();
      const project = await storage.createProject({ name: "Bitig", key: "BIT" });
      baseTask = await storage.saveTask({
        projectId: project.id,
        title: "Detail header turn ended",
        description: "Verify turn ended badge in detail header",
        status: "in_progress",
      });

      vi.spyOn(t3Service, "fetchT3Connection").mockResolvedValue({ connected: true });
      vi.spyOn(t3Service, "fetchT3ProjectMappings").mockResolvedValue([]);
      vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({ run: null, pendingQuestions: [] });
      vi.spyOn(t3Service, "fetchT3Runs").mockResolvedValue({ runs: [] });
      vi.spyOn(t3Service, "fetchT3Capabilities").mockResolvedValue([]);
    });

    function renderDetail(
      taskOverride: Partial<Task> = {},
      agentRun?: AgentRun | null,
    ) {
      const task: Task = { ...baseTask, ...taskOverride };
      return render(
        <FeatureFlagsProvider mode="cloudflare">
          <TaskMentionsProvider projects={[PROJECT]} tasks={[task]}>
            <TaskDetailPage
              task={task}
              projects={[{ ...PROJECT, id: task.projectId }]}
              storage={storage}
              agentRun={agentRun}
              now={NOW}
              onEdit={vi.fn()}
              onDelete={vi.fn()}
              onComplete={vi.fn()}
              onStatusChange={vi.fn()}
            />
          </TaskMentionsProvider>
        </FeatureFlagsProvider>,
      );
    }

    it("renders the turn ended badge in the detail header with run.updatedAt and T3 thread link", () => {
      const run = makeRun(baseTask.id, "finished", {
        updatedAt: TWENTY_MIN_AGO,
        link: "https://t3.example.test/threads/detail-252",
      });
      renderDetail({ status: "in_progress", updatedAt: FIVE_MIN_AGO }, run);

      const header = screen.getByRole("banner");
      const badge = within(header).getByTestId("task-run-badge");
      expect(badge).toHaveAttribute("data-kind", "turn_ended");
      expect(badge).toHaveTextContent("turn ended");
      expect(badge).toHaveTextContent("20 minutes ago");
      expect(badge.querySelector("time")).toHaveAttribute("dateTime", TWENTY_MIN_AGO);

      const threadLink = within(badge).getByRole("link", { name: "Open T3 thread" });
      expect(threadLink).toHaveAttribute("href", "https://t3.example.test/threads/detail-252");
      expect(threadLink).toHaveAttribute("target", "_blank");
      expect(threadLink).toHaveAttribute("rel", "noopener noreferrer");

      expect(screen.queryByTestId("task-run-activity")).not.toBeInTheDocument();
    });

    it("hides the turn ended badge in the detail header when needsHuman is set", () => {
      renderDetail(
        { status: "in_progress", needsHuman: "Confirm rollout window" },
        makeRun(baseTask.id, "finished"),
      );

      expect(screen.queryByTestId("task-run-badge")).not.toBeInTheDocument();
      expect(screen.getByTestId("task-waiting-chip")).toBeInTheDocument();
    });

    it("hides the turn ended badge in the detail header when the task is done", () => {
      renderDetail({ status: "done" }, makeRun(baseTask.id, "finished"));

      expect(screen.queryByTestId("task-run-badge")).not.toBeInTheDocument();
    });

    it("shows the active run badge instead of turn ended when the run is still active", () => {
      renderDetail(
        { status: "in_progress" },
        makeRun(baseTask.id, "working", { updatedAt: FIVE_MIN_AGO }),
      );

      const badge = screen.getByTestId("task-run-badge");
      expect(badge).toHaveAttribute("data-kind", "working");
      expect(badge).not.toHaveTextContent("turn ended");
    });
  });
});

describe("describeRunFailover after a provider NOT_FOUND (BIT-336)", () => {
  const neon = { providerInstanceId: "antigravity", model: "gemini-4-neon", startedAt: ONE_HOUR_AGO } as const;

  it("names the missing model and the model the run moved to", () => {
    const summary = describeRunFailover(
      makeRun("task", "working", {
        providerHistory: [
          { ...neon, leftAt: TWENTY_MIN_AGO, leftReason: "entity_not_found" },
          { providerInstanceId: "codex", model: "gpt-codex", startedAt: TWENTY_MIN_AGO },
        ],
      }),
    );
    expect(summary?.bannerMessage).toBe("gemini-4-neon was not found on Gemini. Continued on gpt-codex.");
  });

  it("reports a fresh session rather than a provider switch", () => {
    const summary = describeRunFailover(
      makeRun("task", "working", {
        providerHistory: [
          { ...neon, leftAt: TWENTY_MIN_AGO, leftReason: "stale_session" },
          { ...neon, startedAt: TWENTY_MIN_AGO, freshSession: true },
        ],
      }),
    );
    expect(summary?.badgeLabel).toBe("Fresh Gemini session");
  });
});
