import type { ProjectT3Thread } from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "../hooks/useRealtime";
import { Overview } from "./Overview";
import { NOW, PROJECT_ALPHA, renderOverview, run, task, WORKING } from "./overview-test-helpers";

describe("Overview sessions and conversations", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app");
  });

  it("loads T3 sessions itself and updates live from realtime events", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.resolve(Response.json({ runs: [run(WORKING, "working")], activeSessions: [] })),
      ),
    );
    render(<Overview mode="cloudflare" projects={[PROJECT_ALPHA]} tasks={[WORKING]} now={NOW} />);

    const working = screen.getByRole("region", { name: /Agents working now/ });
    expect(await within(working).findByRole("link", { name: "ALP-5 Build API" })).toBeInTheDocument();

    act(() => {
      dispatchRealtimeEvent({ type: "agent_run.updated", run: run(WORKING, "waiting_for_approval") });
    });

    expect(within(working).getByText("No agent is working right now.")).toBeInTheDocument();
    const inbox = screen.getByRole("region", { name: /Needs you/ });
    expect(within(inbox).getByText("Agent is waiting for you")).toBeInTheDocument();
  });

  it("reports a failed T3 load with a retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ error: "T3 host unreachable" }, { status: 502 }))),
    );
    render(<Overview mode="cloudflare" projects={[PROJECT_ALPHA]} tasks={[WORKING]} now={NOW} />);

    const working = screen.getByRole("region", { name: /Agents working now/ });
    expect(await within(working).findByRole("alert")).toHaveTextContent(/Could not load T3 sessions/);
    expect(within(working).getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("shows queued runs in Agents working now with Dispatch now and Cancel queued run controls (#BIT-161)", async () => {
    const user = userEvent.setup();
    const onDispatchQueuedRun = vi.fn<(taskId: string) => Promise<void>>().mockResolvedValue(undefined);
    const onCancelQueuedRun = vi.fn<(taskId: string) => Promise<void>>().mockResolvedValue(undefined);
    const queuedTask = task(15, { title: "Queued offline task" });

    renderOverview({
      tasks: [queuedTask],
      agentRuns: [run(queuedTask, "queued", { threadId: "queued:run-15", model: "opus" })],
      onDispatchQueuedRun,
      onCancelQueuedRun,
    });

    const working = screen.getByRole("region", { name: /Agents working now/ });
    expect(within(working).getByText("queued")).toBeInTheDocument();
    expect(within(working).getByRole("link", { name: "ALP-15 Queued offline task" })).toBeInTheDocument();

    await user.click(within(working).getByRole("button", { name: /dispatch now/i }));
    expect(onDispatchQueuedRun).toHaveBeenCalledWith(queuedTask.id);

    await user.click(within(working).getByRole("button", { name: /cancel queued run/i }));
    expect(onCancelQueuedRun).toHaveBeenCalledWith(queuedTask.id);
  });

  it("shows a working thread with no update for over an hour as possibly stuck, with Open and Stop (#BIT-217)", async () => {
    const user = userEvent.setup();
    const onStopRun = vi.fn<(taskId: string) => Promise<void>>().mockResolvedValue(undefined);

    renderOverview({
      agentRuns: [run(WORKING, "working", { model: "opus", updatedAt: "2026-03-10T10:00:00.000Z" })],
      onStopRun,
    });

    const working = screen.getByRole("region", { name: /Agents working now/ });
    const [row] = within(working).getAllByRole("listitem");
    if (row === undefined) throw new Error("expected a working row");
    expect(within(row).getByText("possibly stuck")).toBeInTheDocument();
    expect(within(row).queryByText("working")).not.toBeInTheDocument();
    expect(within(row).getByText(/no update since/)).toHaveTextContent("2 hours ago");
    expect(within(row).getByRole("link", { name: "Open ALP-5 Build API in T3" })).toBeInTheDocument();

    await user.click(within(row).getByRole("button", { name: "Stop" }));
    expect(onStopRun).toHaveBeenCalledWith(WORKING.id);
  });

  it("keeps a recently updated working thread as working, without a Stop control (#BIT-217)", () => {
    renderOverview({
      agentRuns: [run(WORKING, "working", { model: "opus", updatedAt: "2026-03-10T11:55:00.000Z" })],
      onStopRun: vi.fn<(taskId: string) => Promise<void>>(),
    });

    const working = screen.getByRole("region", { name: /Agents working now/ });
    const [row] = within(working).getAllByRole("listitem");
    if (row === undefined) throw new Error("expected a working row");
    expect(within(row).getByText("working")).toBeInTheDocument();
    expect(within(row).queryByText("possibly stuck")).not.toBeInTheDocument();
    expect(within(row).queryByRole("button", { name: "Stop" })).not.toBeInTheDocument();
  });

  it("shows Start a conversation next to Start work and lists the 3 most recent non-archived conversations (#BIT-274)", () => {
    const mkThread = (index: number, overrides: Partial<ProjectT3Thread> = {}): ProjectT3Thread => ({
      id: `01940000-0000-7000-8000-${String(500 + index).padStart(12, "0")}`,
      projectId: PROJECT_ALPHA.id,
      t3ProjectId: "t3",
      threadId: `conv-${String(index)}`,
      title: `Conversation ${String(index)}`,
      state: "finished",
      mode: "planning",
      workspaceStrategy: "root",
      startedAt: "2026-03-10T08:00:00.000Z",
      updatedAt: `2026-03-10T11:0${String(index)}:00.000Z`,
      ...overrides,
    });

    const threads: ProjectT3Thread[] = [
      mkThread(1, { title: "Oldest fourth conversation" }),
      mkThread(4, { title: "Newest roadmap discussion", state: "working" }),
      mkThread(5, { title: "Archived brainstorm", archivedAt: "2026-03-10T11:30:00.000Z" }),
      mkThread(2, { title: "Third recent conversation" }),
      mkThread(3, { title: "Second recent conversation" }),
    ];

    const { unmount } = renderOverview({ t3Connected: true, conversations: threads });

    const convSection = screen.getByRole("region", { name: "Conversations" });
    expect(within(convSection).getByRole("link", { name: "Start a conversation" })).toHaveAttribute(
      "href",
      "/conversations?new=1",
    );

    const recentList = within(convSection).getByRole("list", { name: "Recent conversations" });
    const items = within(recentList).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("Newest roadmap discussion");
    expect(items[1]).toHaveTextContent("Second recent conversation");
    expect(items[2]).toHaveTextContent("Third recent conversation");
    expect(within(recentList).queryByText("Oldest fourth conversation")).not.toBeInTheDocument();
    expect(within(recentList).queryByText("Archived brainstorm")).not.toBeInTheDocument();
    expect(within(recentList).getByRole("link", { name: /Newest roadmap discussion/ })).toHaveAttribute(
      "href",
      `/projects/ALP/conversations/${threads[1]?.id ?? ""}`,
    );
    expect(within(convSection).getByRole("link", { name: "All conversations" })).toHaveAttribute(
      "href",
      "/conversations",
    );

    unmount();
    renderOverview({ mode: "local", conversations: threads });
    expect(screen.queryByRole("region", { name: "Conversations" })).not.toBeInTheDocument();
  });
});
