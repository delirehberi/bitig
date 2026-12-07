import { InMemoryStorage, type AgentRun, type Task } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskMentionsProvider } from "../../domain/task-mentions-context";
import * as t3Service from "../../services/t3";
import { TaskDetailPage } from "./TaskDetailPage";
import { describeRunFailover } from "./run-failover-labels";
import { FIVE_MIN_AGO, NOW, ONE_HOUR_AGO, PROJECT, TWENTY_MIN_AGO, makeRun } from "./TaskRunBadge.fixtures";

describe('TaskRunBadge "turn ended" state, detail header (BIT-252)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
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
