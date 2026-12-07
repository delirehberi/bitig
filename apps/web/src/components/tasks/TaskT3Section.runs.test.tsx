import { InMemoryStorage, type AgentRun, type Project, type Task } from "@bitig/core";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { continueTaskT3Run, fetchTaskT3Run, resumeTaskT3Run, respondToTaskT3PendingRequest } from "../../services/t3";
import type * as T3Service from "../../services/t3";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { TaskT3Section } from "./TaskT3Section";
import { makeRun, openT3Section } from "./TaskT3Section.fixtures";

vi.mock("../../services/t3", async (importActual) => ({
  T3WorkspaceBusyApiError: (await importActual<typeof T3Service>()).T3WorkspaceBusyApiError,
  continueTaskT3Run: vi.fn(),
  dispatchTaskT3Run: vi.fn(),
  fetchT3Runs: vi.fn(() => Promise.resolve({ runs: [] })),
  fetchTaskT3Run: vi.fn(),
  fetchT3Connection: vi.fn(() => Promise.resolve({ connected: false })),
  fetchT3ProjectMappings: vi.fn(() => Promise.resolve([])),
  fetchT3Capabilities: vi.fn(() => Promise.resolve([])),
  respondToTaskT3PendingRequest: vi.fn(),
  resumeTaskT3Run: vi.fn(),
  startTaskT3Run: vi.fn(),
  stopTaskT3Run: vi.fn(),
}));

describe("TaskT3Section", () => {
  let project: Project;
  let task: Task;

  beforeEach(async () => {
    vi.mocked(fetchTaskT3Run).mockReset();
    const storage = new InMemoryStorage();
    project = await storage.createProject({ name: "Bitig" });
    task = await storage.saveTask({ projectId: project.id, title: "Run in T3" });
  });
  describe("interactive pending questions (#BIT-255)", () => {
    it("refreshes pending questions when agent_run.updated transitions to waiting_for_approval, and clears needsHuman on answer", async () => {
      const user = userEvent.setup();
      const onTaskUpdated = vi.fn();
      const workingRun = makeRun(task.id, "working");
      const waitingRun = makeRun(task.id, "waiting_for_approval");
      const resumedRun = makeRun(task.id, "working");
      const askingTask: Task = { ...task, needsHuman: "Scope: Include migration?" };
      const clearedTask: Task = { ...task };

      vi.mocked(fetchTaskT3Run)
        .mockResolvedValueOnce({ run: workingRun, pendingQuestions: [] })
        .mockResolvedValueOnce({
          run: waitingRun,
          task: askingTask,
          pendingRequestId: "req-99",
          pendingQuestions: [
            {
              id: "q-scope",
              header: "Scope",
              question: "Include migration?",
              options: [{ label: "Yes" }, { label: "No" }],
            },
          ],
        });
      vi.mocked(respondToTaskT3PendingRequest).mockResolvedValue({
        run: resumedRun,
        task: clearedTask,
        pendingQuestions: [],
      });

      render(
        <TaskT3Section
          task={task}
          project={project}
          initialRun={workingRun}
          hasUnfinishedDependencies={false}
          onTaskUpdated={onTaskUpdated}
        />,
      );
      await openT3Section(user);

      await waitFor(() => {
        expect(fetchTaskT3Run).toHaveBeenCalledTimes(1);
      });

      act(() => {
        dispatchRealtimeEvent({ type: "agent_run.updated", run: waitingRun });
      });

      const select = await screen.findByLabelText("Scope: Include migration?");
      expect(onTaskUpdated).toHaveBeenCalledWith(askingTask);

      await user.selectOptions(select, "Yes");
      await user.click(screen.getByRole("button", { name: /submit answer/i }));

      await waitFor(() => {
        expect(respondToTaskT3PendingRequest).toHaveBeenCalledWith(task.id, {
          requestId: "req-99",
          answers: { "q-scope": "Yes" },
        });
      });
      expect(onTaskUpdated).toHaveBeenCalledWith(clearedTask);
      expect(screen.queryByLabelText("Scope: Include migration?")).not.toBeInTheDocument();
    });
  });

  describe("failover and paused runs (#BIT-301)", () => {
    it("shows paused banner with Resume now, Continue on picker, and provider history", async () => {
      const user = userEvent.setup();
      vi.mocked(resumeTaskT3Run).mockReset();
      vi.mocked(continueTaskT3Run).mockReset();

      const pausedRun: AgentRun = {
        ...makeRun(task.id, "limited"),
        providerInstanceId: "claudeAgent",
        model: "claude-opus-4-7",
        levelKey: "standard",
        resumeAt: new Date(Date.now() + 60 * 60_000).toISOString(),
        providerHistory: [
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus-4-7",
            levelKey: "standard",
            startedAt: "2026-11-01T10:00:00.000Z",
            leftAt: "2026-11-01T10:20:00.000Z",
            leftReason: "usage_limit",
          },
        ],
      };

      const continueOptions = [
        {
          providerInstanceId: "codex",
          model: "gpt-5.4",
          levelKey: "standard",
          levelLabel: "Standard",
          available: true,
        },
        {
          providerInstanceId: "antigravity",
          model: "gemini-3.1-pro",
          levelKey: "strong",
          levelLabel: "Strong",
          available: true,
        },
      ];

      vi.mocked(fetchTaskT3Run).mockResolvedValue({
        run: pausedRun,
        pendingQuestions: [],
        continueOptions,
      });

      vi.mocked(resumeTaskT3Run).mockResolvedValueOnce({
        resumed: false,
        run: pausedRun,
        pendingQuestions: [],
        continueOptions,
        message: "All providers are still at their usage limit.",
      });

      const continuedRun: AgentRun = {
        ...makeRun(task.id, "working"),
        providerInstanceId: "antigravity",
        model: "gemini-3.1-pro",
        levelKey: "strong",
        providerHistory: [
          ...(pausedRun.providerHistory ?? []),
          {
            providerInstanceId: "antigravity",
            model: "gemini-3.1-pro",
            levelKey: "strong",
            startedAt: "2026-11-01T10:25:00.000Z",
          },
        ],
      };

      vi.mocked(continueTaskT3Run).mockResolvedValueOnce({
        run: continuedRun,
        pendingQuestions: [],
        continueOptions: [],
      });

      render(<TaskT3Section task={task} project={project} hasUnfinishedDependencies={false} />);
      await openT3Section(user);

      const banner = await screen.findByTestId("t3-failover-banner");
      expect(banner).toHaveTextContent(/all providers at limit/i);

      const history = screen.getByTestId("t3-provider-history");
      expect(history).toHaveTextContent("Claude");
      expect(history).toHaveTextContent("claude-opus-4-7");
      expect(history).toHaveTextContent("usage limit");

      // Resume now surfaces the still-limited message when no provider is free yet
      await user.click(screen.getByRole("button", { name: "Resume now" }));
      expect(resumeTaskT3Run).toHaveBeenCalledWith(task.id);
      expect(await screen.findByTestId("t3-failover-banner")).toHaveTextContent(
        "All providers are still at their usage limit.",
      );

      // Continue on picks a confirmed model at the same level or above and switches the run
      const modelPicker = screen.getByRole("combobox", { name: "Continue on model" });
      await user.selectOptions(modelPicker, "antigravity::gemini-3.1-pro");
      await user.click(screen.getByRole("button", { name: "Continue on gemini-3.1-pro" }));

      expect(continueTaskT3Run).toHaveBeenCalledWith(task.id, {
        providerInstanceId: "antigravity",
        model: "gemini-3.1-pro",
      });

      expect(await screen.findByTestId("t3-failover-banner")).toHaveTextContent(
        "On Gemini (Claude at limit)",
      );
      expect(screen.getByTestId("t3-provider-history")).toHaveTextContent("gemini-3.1-pro");
    });

    it("updates run immediately when Resume now finds an available provider", async () => {
      const user = userEvent.setup();
      vi.mocked(resumeTaskT3Run).mockReset();

      const pausedRun: AgentRun = {
        ...makeRun(task.id, "limited"),
        providerInstanceId: "claudeAgent",
        model: "claude-opus-4-7",
        resumeAt: new Date(Date.now() + 30 * 60_000).toISOString(),
        providerHistory: [
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus-4-7",
            startedAt: "2026-11-01T10:00:00.000Z",
            leftAt: "2026-11-01T10:15:00.000Z",
            leftReason: "usage_limit",
          },
        ],
      };

      const resumedRun: AgentRun = {
        ...makeRun(task.id, "working"),
        providerInstanceId: "codex",
        model: "gpt-5.4",
        providerHistory: [
          ...(pausedRun.providerHistory ?? []),
          {
            providerInstanceId: "codex",
            model: "gpt-5.4",
            startedAt: "2026-11-01T10:16:00.000Z",
          },
        ],
      };

      vi.mocked(fetchTaskT3Run).mockResolvedValue({ run: pausedRun, pendingQuestions: [] });
      vi.mocked(resumeTaskT3Run).mockResolvedValue({
        resumed: true,
        run: resumedRun,
        pendingQuestions: [],
      });

      render(<TaskT3Section task={task} project={project} hasUnfinishedDependencies={false} />);
      await openT3Section(user);

      await user.click(await screen.findByRole("button", { name: "Resume now" }));
      expect(resumeTaskT3Run).toHaveBeenCalledWith(task.id);
      expect(await screen.findByTestId("t3-failover-banner")).toHaveTextContent(
        "On GPT Codex (Claude at limit)",
      );
    });
  });
});
