import {
  InMemoryStorage,
  T3_PERMISSION_REQUIRED_MESSAGE,
  T3_REQUEST_UNKNOWN_MESSAGE,
  type Project,
  type Task,
} from "@bitig/core";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchTaskT3Run } from "../../services/t3";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { TaskT3Section } from "./TaskT3Section";
import { T3PermissionNotice } from "./T3PermissionNotice";
import { makeRun, openT3Section } from "./TaskT3Section.fixtures";

vi.mock("../../services/t3", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchTaskT3Run: vi.fn(),
  fetchT3Connection: vi.fn(() => Promise.resolve({ connected: false })),
  fetchT3ProjectMappings: vi.fn(() => Promise.resolve([])),
  fetchT3Capabilities: vi.fn(() => Promise.resolve([])),
}));

describe("task permission requests (#BIT-394)", () => {
  let task: Task;
  let project: Project;
  beforeEach(async () => {
    vi.mocked(fetchTaskT3Run).mockReset();
    const storage = new InMemoryStorage();
    project = await storage.createProject({ name: "Bitig" });
    task = await storage.saveTask({ projectId: project.id, title: "Run in T3" });
  });

  it("explains unreadable permissions, reports the send guard, and clears both when T3 resumes", async () => {
    const user = userEvent.setup();
    const waiting = { ...makeRun(task.id, "waiting_for_approval"), link: "https://t3.example/thread-1" };
    const onT3ContextChange = vi.fn();
    vi.mocked(fetchTaskT3Run).mockResolvedValue({ run: waiting, pendingQuestions: [] });
    render(
      <TaskT3Section
        task={task}
        project={project}
        initialRun={waiting}
        hasUnfinishedDependencies={false}
        onT3ContextChange={onT3ContextChange}
      />,
    );
    await openT3Section(user);
    expect(await screen.findByText(T3_PERMISSION_REQUIRED_MESSAGE)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Answer in T3" })).toHaveAttribute("href", waiting.link);
    expect(onT3ContextChange).toHaveBeenLastCalledWith(expect.objectContaining({ hasPermissionRequest: true }));
    const working = { ...waiting, state: "working" as const };
    vi.mocked(fetchTaskT3Run).mockResolvedValue({ run: working, pendingQuestions: [] });
    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.updated", run: working });
    });
    await waitFor(() => {
      expect(screen.queryByText(T3_PERMISSION_REQUIRED_MESSAGE)).not.toBeInTheDocument();
    });
    expect(onT3ContextChange).toHaveBeenLastCalledWith({ run: working, capabilities: [] });
  });

  it("does not call a request T3 could not read a permission", async () => {
    const user = userEvent.setup();
    const waiting = { ...makeRun(task.id, "waiting_for_approval"), link: "https://t3.example/thread-1" };
    vi.mocked(fetchTaskT3Run).mockResolvedValue({ run: waiting, pendingQuestions: [], pendingRequestUnreadable: true });
    render(<TaskT3Section task={task} project={project} initialRun={waiting} hasUnfinishedDependencies={false} />);
    await openT3Section(user);
    expect(await screen.findByText(T3_REQUEST_UNKNOWN_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByText(T3_PERMISSION_REQUIRED_MESSAGE)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Answer in T3" })).toHaveAttribute("href", waiting.link);
  });

  it("does not render executable URLs as an answer link", () => {
    render(<T3PermissionNotice link="javascript:alert(document.cookie)" isUnknown={false} />);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByText("Open this thread on its T3 host to answer.")).toBeInTheDocument();
  });
});
