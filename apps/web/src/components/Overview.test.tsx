import type { Task } from "@bitig/core";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NEEDS_YOU_VISIBLE_LIMIT } from "./dashboard/NeedsYou";
import {
  BACKLOG,
  DONE,
  LONG_AGO,
  PROJECT_ALPHA,
  renderOverview,
  run,
  STALLED,
  task,
  WAITING,
  WORKING,
} from "./overview-test-helpers";

describe("Overview", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/app");
  });

  it("groups what needs the person, most urgent first, with direct actions", async () => {
    const user = userEvent.setup();
    const onArchiveTask = vi.fn();
    const onApproveTask = vi.fn();
    renderOverview({ onArchiveTask, onApproveTask });

    const inbox = screen.getByRole("region", { name: /Needs you/ });
    expect(within(inbox).getByText("4")).toBeInTheDocument();

    const waiting = within(inbox).getByRole("region", { name: "Waiting on you" });
    const rows = within(waiting).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("data-reason"))).toEqual([
      "thread_waiting",
      "needs_human",
      "review_done",
    ]);
    expect(within(waiting).getByText("3")).toBeInTheDocument();
    expect(within(waiting).queryByText("Proposed refactor")).not.toBeInTheDocument();

    const approvals = screen.getByRole("region", { name: "Backlog approvals" });
    expect(within(approvals).getByText("1")).toBeInTheDocument();
    expect(within(approvals).getByText("Proposed refactor")).toBeInTheDocument();
    expect(within(approvals).getByRole("link", { name: "Open: ALP-3 Proposed refactor" })).toHaveAttribute(
      "href",
      "/app?task=ALP-3",
    );
    await user.click(within(approvals).getByRole("button", { name: "Approve ALP-3 Proposed refactor" }));
    expect(onApproveTask).toHaveBeenCalledWith(expect.objectContaining({ id: BACKLOG.id }));

    expect(within(inbox).getByRole("link", { name: "Open ALP-1 Configure billing in T3" })).toHaveAttribute(
      "href",
      "https://t3.example.test/thread-1",
    );
    expect(within(inbox).getByRole("link", { name: "Respond: ALP-1 Configure billing" })).toHaveAttribute(
      "href",
      "/app?task=ALP-1",
    );
    expect(within(inbox).getByText("Postgres or SQLite?")).toBeInTheDocument();

    await user.click(within(inbox).getByRole("button", { name: "Archive Write docs" }));
    expect(onArchiveTask).toHaveBeenCalledWith(DONE);
  });

  it("shows an agent that ended while its task is still in progress", () => {
    renderOverview({ tasks: [WORKING], agentRuns: [run(WORKING, "failed")] });
    const inbox = screen.getByRole("region", { name: /Needs you/ });
    expect(within(inbox).getByText("Agent failed")).toBeInTheDocument();
    expect(within(inbox).getByRole("link", { name: "Review: ALP-5 Build API" })).toBeInTheDocument();
  });

  it("shows the interactive question text on a thread_waiting row in Needs you (#BIT-255)", () => {
    const asking = { ...WAITING, needsHuman: "Scope: Should we include migration?" };
    renderOverview({ tasks: [asking], agentRuns: [run(asking, "waiting_for_approval")] });
    const inbox = screen.getByRole("region", { name: /Needs you/ });
    const row = within(inbox).getByRole("listitem");
    expect(row.getAttribute("data-reason")).toBe("thread_waiting");
    expect(within(row).getByText("Scope: Should we include migration?")).toBeInTheDocument();
  });

  it("shows an empty inbox and collapses a long one", async () => {
    const user = userEvent.setup();
    const { unmount } = renderOverview({ tasks: [], agentRuns: [] });
    expect(screen.getByText("Nothing needs you right now.")).toBeInTheDocument();
    unmount();

    const total = NEEDS_YOU_VISIBLE_LIMIT + 2;
    const doneTasks = Array.from({ length: total }, (_, index) =>
      task(20 + index, { status: "done", completedAt: LONG_AGO }),
    );
    renderOverview({ tasks: doneTasks, agentRuns: [] });
    const inbox = screen.getByRole("region", { name: /Needs you/ });
    expect(within(inbox).getAllByRole("listitem")).toHaveLength(NEEDS_YOU_VISIBLE_LIMIT);
    await user.click(within(inbox).getByRole("button", { name: "Show 2 more" }));
    expect(within(inbox).getAllByRole("listitem")).toHaveLength(total);
  });

  it("lists agents working now with model, start time, next subtask and thread link", () => {
    renderOverview();
    const working = screen.getByRole("region", { name: /Agents working now/ });
    const rows = within(working).getAllByRole("listitem");
    expect(rows).toHaveLength(1);
    const [row] = rows;
    if (row === undefined) throw new Error("expected a working row");
    expect(within(row).getByRole("link", { name: "ALP-5 Build API" })).toHaveAttribute("href", "/app?task=ALP-5");
    expect(within(row).getByText(/opus · started/)).toBeInTheDocument();
    expect(within(row).getByText("2 hours ago")).toBeInTheDocument();
    expect(within(row).getByText("Validation")).toBeInTheDocument();
    expect(within(row).getByRole("link", { name: "Open ALP-5 Build API in T3" })).toBeInTheDocument();
  });

  it("shows project-level threads without a task", () => {
    renderOverview({
      agentRuns: [],
      activeSessions: [
        {
          threadId: "thread-p",
          projectId: PROJECT_ALPHA.id,
          t3ProjectId: "t3",
          state: "working",
          title: "Ad-hoc chat",
        },
      ],
    });
    const working = screen.getByRole("region", { name: /Agents working now/ });
    expect(within(working).getByText("Ad-hoc chat")).toBeInTheDocument();
  });

  it("shows an umbrella session waiting on a child task in Agents working now (#BIT-141)", () => {
    const umbrella = task(10, { title: "Umbrella task" });
    const child = task(11, { title: "Child task" });
    renderOverview({
      tasks: [umbrella, child],
      agentRuns: [run(umbrella, "waiting_subagent", { waitingForTaskId: child.id }), run(child, "working")],
    });
    const working = screen.getByRole("region", { name: /Agents working now/ });
    expect(within(working).getByText("waiting for subagent")).toBeInTheDocument();
    expect(within(working).getByText("#ALP-11")).toBeInTheDocument();
    expect(within(working).getByRole("link", { name: /#ALP-11.*Child task/i })).toHaveAttribute(
      "href",
      "/app?task=ALP-11",
    );
    expect(within(working).getByRole("link", { name: /Child thread/i })).toHaveAttribute(
      "href",
      "https://t3.example.test/thread-11",
    );
  });

  it("hides the T3 board without a Worker backend", () => {
    renderOverview({ mode: "local", agentRuns: [] });
    expect(screen.queryByRole("region", { name: /Agents working now/ })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Stalled/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /in T3$/ })).not.toBeInTheDocument();
  });

  it("starts a stalled task in T3 and shows a failure on its row", async () => {
    const user = userEvent.setup();
    const onStartT3Thread = vi
      .fn<(task: Task) => Promise<void>>()
      .mockRejectedValueOnce(new Error("Project is not mapped to a T3 project"))
      .mockResolvedValueOnce(undefined);
    renderOverview({ onStartT3Thread });

    const stalled = screen.getByRole("region", { name: /Stalled/ });
    expect(within(stalled).getAllByRole("listitem")).toHaveLength(1);
    const start = within(stalled).getByRole("button", { name: "Start ALP-6 Forgotten task in T3" });

    await user.click(start);
    expect(onStartT3Thread).toHaveBeenCalledWith(STALLED);
    expect(await within(stalled).findByRole("alert")).toHaveTextContent("Project is not mapped to a T3 project");

    await user.click(start);
    expect(within(stalled).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("links Start work to the Queue page's prompt in Cloudflare mode, and hides it in local mode", () => {
    const { unmount } = renderOverview();
    const startWorkLinks = screen.getAllByRole("link", { name: "Start work" });
    expect(startWorkLinks.length).toBeGreaterThan(0);
    for (const link of startWorkLinks) {
      expect(link).toHaveAttribute("href", "/queue?new=1");
    }
    unmount();

    renderOverview({ mode: "local" });
    expect(screen.queryByRole("link", { name: "Start work" })).not.toBeInTheDocument();
  });

  it("shows one Connect T3 banner when no T3 host is connected, and none when one is", () => {
    const { unmount } = renderOverview({ t3Connected: false });
    expect(screen.getAllByRole("link", { name: "Connect T3" })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Connect T3" })).toHaveAttribute("href", "/settings");
    unmount();

    renderOverview({ t3Connected: true });
    expect(screen.queryByRole("link", { name: "Connect T3" })).not.toBeInTheDocument();
  });

  it("puts the status chips under the header, linking to the Needs you counts", () => {
    renderOverview();
    const status = screen.getByRole("navigation", { name: "Status" });
    expect(within(status).getByRole("link", { name: /Needs you/ })).toHaveAttribute(
      "href",
      "#needs-you-waiting-heading",
    );
  });

  it("shows the away summary first and replaces Recent in the dashboard flow", () => {
    renderOverview();
    const summary = screen.getByRole("region", { name: "While you were away" });
    const needsYou = screen.getByRole("region", { name: /Needs you/ });
    const working = screen.getByRole("region", { name: /Agents working now/ });
    const queue = screen.getByRole("region", { name: "Queue" });
    expect(summary.compareDocumentPosition(needsYou) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(needsYou.compareDocumentPosition(working) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(working.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Recent" })).not.toBeInTheDocument();
  });

  it("groups changed tasks by outcome, keeps a child under its umbrella, and dismisses the summary", async () => {
    const user = userEvent.setup();
    const umbrella = task(30, { title: "Release project", status: "todo" });
    const finished = task(31, {
      title: "Ship API",
      status: "done",
      completedAt: "2026-03-10T11:30:00.000Z",
      updatedAt: "2026-03-10T11:30:00.000Z",
      parentId: umbrella.id,
    });
    const stuck = task(32, { title: "Fix deployment", updatedAt: "2026-03-10T11:31:00.000Z" });
    const waiting = task(33, {
      title: "Choose database",
      needsHuman: "Pick Postgres or SQLite",
      updatedAt: "2026-03-10T11:32:00.000Z",
    });
    const working = task(34, { title: "Build dashboard", updatedAt: "2026-03-10T11:33:00.000Z" });
    const onDismissSummary = vi.fn(() => Promise.resolve("2026-03-10T12:00:00.000Z"));
    renderOverview({
      tasks: [umbrella, finished, stuck, waiting, working],
      agentRuns: [
        run(stuck, "failed", { updatedAt: "2026-03-10T11:31:00.000Z" }),
        run(waiting, "waiting_for_approval", { updatedAt: "2026-03-10T11:32:00.000Z" }),
        run(working, "working", { updatedAt: "2026-03-10T11:33:00.000Z" }),
      ],
      lastDismissedAt: LONG_AGO,
      onDismissSummary,
    });

    const summary = screen.getByRole("region", { name: "While you were away" });
    expect(within(summary).getByRole("heading", { name: "Finished 1" })).toBeInTheDocument();
    expect(within(summary).getByRole("heading", { name: "Stuck or failed 1" })).toBeInTheDocument();
    expect(within(summary).getByRole("heading", { name: "Waiting for you 1" })).toBeInTheDocument();
    expect(within(summary).getByRole("heading", { name: "Still working 1" })).toBeInTheDocument();
    const finishedLink = within(summary).getByRole("link", { name: "Ship API Open" });
    expect(finishedLink).toHaveAttribute("href", "/app?task=ALP-31");
    expect(within(summary).getByText("Release project")).toBeInTheDocument();

    await user.click(within(summary).getByRole("button", { name: "Dismiss" }));
    expect(onDismissSummary).toHaveBeenCalledOnce();
    expect(screen.queryByRole("region", { name: "While you were away" })).not.toBeInTheDocument();
  });

  it("invites creating a project when there are none", () => {
    renderOverview({ projects: [], tasks: [] });
    expect(screen.getByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Needs you/ })).not.toBeInTheDocument();
  });
});
