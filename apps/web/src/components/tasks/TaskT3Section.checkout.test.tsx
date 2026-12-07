import { InMemoryStorage, type AgentRun, type Project, type Task } from "@bitig/core";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  T3WorkspaceBusyApiError,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3ProjectMappings,
  fetchT3Runs,
  fetchTaskT3Run,
  startTaskT3Run,
} from "../../services/t3";
import type * as T3Service from "../../services/t3";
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
  describe("root checkout guard (#BIT-134)", () => {
    const T3_PROJECT_ID = "t3-proj";
    const BUSY_LINK = "https://t3.example.test/threads/thread-busy";

    beforeEach(() => {
      vi.mocked(fetchTaskT3Run).mockResolvedValue({ run: null, pendingQuestions: [] });
      vi.mocked(fetchT3Connection).mockResolvedValue({ connected: true, expired: false });
      vi.mocked(fetchT3ProjectMappings).mockResolvedValue([
        {
          projectId: project.id,
          t3ProjectId: T3_PROJECT_ID,
          t3ProjectTitle: "Bitig Workspace",
          updatedAt: "2026-11-01T00:00:00.000Z",
        },
      ]);
      vi.mocked(fetchT3Runs).mockReset().mockResolvedValue({ runs: [] });
      vi.mocked(startTaskT3Run).mockReset();
    });

    it("warns and disables Start when another task's root session is active, but not for an isolated worktree", async () => {
      const user = userEvent.setup();
      const busyRun: AgentRun = {
        ...makeRun("01940000-0000-7000-8000-0000000000ff", "working"),
        threadId: "thread-busy",
        t3ProjectId: T3_PROJECT_ID,
        workspaceStrategy: "root",
        link: BUSY_LINK,
      };
      vi.mocked(fetchT3Runs).mockResolvedValue({ runs: [busyRun] });
      render(<TaskT3Section task={task} project={project} hasUnfinishedDependencies={false} />);
      await openT3Section(user);

      const worktreeBox = await screen.findByRole("checkbox", { name: /isolated git worktree/i });
      const startButton = screen.getByRole("button", { name: /start in t3/i });
      expect(fetchT3Runs).not.toHaveBeenCalled();

      await user.click(worktreeBox);
      expect(await screen.findByRole("status")).toHaveTextContent(/active in this project's root checkout/i);
      expect(screen.queryByRole("link", { name: /open in t3/i })).not.toBeInTheDocument();
      expect(startButton).toBeDisabled();

      await user.click(worktreeBox);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(startButton).toBeEnabled();
    });

    it("ignores worktree runs and runs in other T3 projects", async () => {
      const user = userEvent.setup();
      vi.mocked(fetchT3Runs).mockResolvedValue({
        runs: [
          {
            ...makeRun("01940000-0000-7000-8000-0000000000aa", "working"),
            t3ProjectId: T3_PROJECT_ID,
            workspaceStrategy: "worktree",
          },
          {
            ...makeRun("01940000-0000-7000-8000-0000000000bb", "working"),
            t3ProjectId: "other-proj",
            workspaceStrategy: "root",
          },
        ],
      });
      render(<TaskT3Section task={task} project={project} hasUnfinishedDependencies={false} />);
      await openT3Section(user);

      await user.click(await screen.findByRole("checkbox", { name: /isolated git worktree/i }));
      await vi.waitFor(() => {
        expect(fetchT3Runs).toHaveBeenCalled();
      });
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /start in t3/i })).toBeEnabled();
    });

    it("shows the server's refusal without a link to the busy thread (#BIT-281)", async () => {
      const user = userEvent.setup();
      const message = "Another T3 session (BIT-9) is working in this project's root checkout.";
      vi.mocked(startTaskT3Run).mockRejectedValue(
        new T3WorkspaceBusyApiError(409, message, { threadId: "thread-busy", state: "working", link: BUSY_LINK }),
      );
      render(<TaskT3Section task={task} project={project} hasUnfinishedDependencies={false} />);
      await openT3Section(user);

      await user.click(await screen.findByRole("checkbox", { name: /isolated git worktree/i }));
      await user.click(screen.getByRole("button", { name: /start in t3/i }));

      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(message);
      expect(screen.queryByRole("link", { name: /open busy thread/i })).not.toBeInTheDocument();
      expect(startTaskT3Run).toHaveBeenCalledWith(task.id, { workspaceStrategy: "root" });
    });

    it("passes selected workspace strategy, model, and permission scope (runtimeMode) when launching (#BIT-166)", async () => {
      const user = userEvent.setup();
      vi.mocked(fetchT3Capabilities).mockResolvedValue([
        {
          providerInstanceId: "prov-claude",
          displayName: "Claude Code",
          model: "claude-opus-4-7",
          label: "Claude Opus 4.7",
        },
      ]);
      vi.mocked(startTaskT3Run).mockResolvedValue({
        run: {
          ...makeRun(task.id, "working"),
          workspaceStrategy: "worktree",
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
        },
        task: { ...task, status: "in_progress" },
      });

      render(<TaskT3Section task={task} project={project} hasUnfinishedDependencies={false} />);
      await openT3Section(user);

      const scopeSelect = await screen.findByRole("combobox", { name: /t3 permission scope/i });
      const modelSelect = await screen.findByRole("combobox", { name: /t3 model/i });

      await user.selectOptions(scopeSelect, "approval-required");
      await user.selectOptions(modelSelect, "prov-claude::claude-opus-4-7");
      await user.click(screen.getByRole("button", { name: /start in t3/i }));

      expect(startTaskT3Run).toHaveBeenCalledWith(task.id, {
        workspaceStrategy: "worktree",
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        runtimeMode: "approval-required",
      });
    });
  });
});
