import type { AgentRun, Project, ProjectT3Thread, Task } from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "../hooks/useRealtime";
import { NEEDS_YOU_VISIBLE_LIMIT } from "./dashboard/NeedsYou";
import { Overview } from "./Overview";

const NOW = new Date("2026-03-10T12:00:00.000Z");
const LONG_AGO = "2026-03-01T00:00:00.000Z";

const PROJECT_ALPHA: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Alpha",
  key: "ALP",
  description: "",
  kind: "paid",
  createdAt: LONG_AGO,
  updatedAt: LONG_AGO,
};

function task(number: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `01940000-0000-7000-8000-${String(100 + number).padStart(12, "0")}`,
    projectId: PROJECT_ALPHA.id,
    title: `Task ${String(number)}`,
    description: "",
    status: "in_progress",
    number,
    isPublic: false,
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
    ...overrides,
  };
}

function run(forTask: Task, state: AgentRun["state"], overrides: Partial<AgentRun> = {}): AgentRun {
  return {
    id: `01940000-0000-7000-8000-${String(900 + Number(forTask.number)).padStart(12, "0")}`,
    taskId: forTask.id,
    t3ProjectId: "t3",
    threadId: `thread-${String(forTask.number)}`,
    link: `https://t3.example.test/thread-${String(forTask.number)}`,
    state,
    startedAt: "2026-03-10T10:00:00.000Z",
    updatedAt: "2026-03-10T11:00:00.000Z",
    ...overrides,
  };
}

const WAITING = task(1, { title: "Configure billing" });
const QUESTION = task(2, { title: "Pick a database", needsHuman: "Postgres or SQLite?" });
const BACKLOG = task(3, { title: "Proposed refactor", status: "todo", pendingApproval: true, needsHuman: "Worth it?" });
const DONE = task(4, { title: "Write docs", status: "done", completedAt: LONG_AGO });
const WORKING = task(5, {
  title: "Build API",
  checklist: [
    { text: "Routes", done: true },
    { text: "Validation", done: false },
  ],
});
const STALLED = task(6, { title: "Forgotten task" });

const TASKS = [WAITING, QUESTION, BACKLOG, DONE, WORKING, STALLED];
const RUNS = [run(WAITING, "waiting_for_approval"), run(WORKING, "working", { model: "opus" })];

function renderOverview(props: Partial<Parameters<typeof Overview>[0]> = {}) {
  return render(
    <Overview
      mode="cloudflare"
      projects={[PROJECT_ALPHA]}
      tasks={TASKS}
      agentRuns={RUNS}
      activeSessions={[]}
      queues={[]}
      t3Connected
      now={NOW}
      {...props}
    />,
  );
}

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
    expect(within(inbox).getByText("5")).toBeInTheDocument();

    const waiting = within(inbox).getByRole("region", { name: "Waiting on you" });
    const rows = within(waiting).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("data-reason"))).toEqual([
      "thread_waiting",
      "needs_human",
      "review_done",
    ]);
    expect(within(waiting).getByText("3")).toBeInTheDocument();
    expect(within(waiting).queryByText("Proposed refactor")).not.toBeInTheDocument();

    const approvals = within(inbox).getByRole("region", { name: "Awaiting approval" });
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
        { threadId: "thread-p", projectId: PROJECT_ALPHA.id, t3ProjectId: "t3", state: "working", title: "Ad-hoc chat" },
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
      agentRuns: [
        run(umbrella, "waiting_subagent", { waitingForTaskId: child.id }),
        run(child, "working"),
      ],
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
    // The header button and the empty Queue summary both start work on the same prompt.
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

  it("stacks Needs you, Working, Queue summary and Recent in that order for a single column", () => {
    renderOverview();
    const needsYou = screen.getByRole("region", { name: /Needs you/ });
    const working = screen.getByRole("region", { name: /Agents working now/ });
    const queue = screen.getByRole("region", { name: "Queue" });
    const recent = screen.getByRole("region", { name: "Recent" });
    expect(needsYou.compareDocumentPosition(working) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(working.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(queue.compareDocumentPosition(recent) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("invites creating a project when there are none", () => {
    renderOverview({ projects: [], tasks: [] });
    expect(screen.getByRole("heading", { name: "No projects yet" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /Needs you/ })).not.toBeInTheDocument();
  });

  it("loads T3 sessions itself and updates live from realtime events", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() => Promise.resolve(Response.json({ runs: [run(WORKING, "working")], activeSessions: [] }))),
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
    expect(
      within(recentList).getByRole("link", { name: /Newest roadmap discussion/ }),
    ).toHaveAttribute("href", `/projects/ALP/conversations/${threads[1]?.id ?? ""}`);
    expect(within(convSection).getByRole("link", { name: "All conversations" })).toHaveAttribute(
      "href",
      "/conversations",
    );

    unmount();
    renderOverview({ mode: "local", conversations: threads });
    expect(screen.queryByRole("region", { name: "Conversations" })).not.toBeInTheDocument();
  });
});
