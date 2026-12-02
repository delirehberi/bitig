import type { AgentRun, HierarchyMode, Project, Task } from "@bitig/core";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeatureFlagsProvider } from "../../domain/feature-context";
import { TaskMentionsProvider } from "../../domain/task-mentions-context";
import { MemoryStorage } from "../../test/notification-fixtures";
import { SHOW_SUBTASKS_STORAGE_KEY, TasksView } from "./TasksView";

const TIMESTAMP = "2026-12-01T12:00:00.000Z";

const PROJECT_BIT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  key: "BIT",
  description: "",
  kind: "paid",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const PROJECT_OTHER: Project = {
  id: "01940000-0000-7000-8000-000000000002",
  name: "Other",
  key: "OTH",
  description: "",
  kind: "hobby",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

function makeTask(number: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `01940000-0000-7000-8000-${String(number).padStart(12, "0")}`,
    projectId: PROJECT_BIT.id,
    title: `Task ${String(number)}`,
    description: "",
    status: "todo",
    number,
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

interface RenderOptions {
  readonly tasks: Task[];
  readonly projects?: Project[];
  readonly agentRuns?: AgentRun[];
  readonly hierarchyMode?: HierarchyMode;
  readonly selectedProjectId?: string;
  readonly searchQuery?: string;
  readonly needsHumanOnly?: boolean;
  readonly blockedOnly?: boolean;
  readonly awaitingApprovalOnly?: boolean;
}

function renderTasksView({
  tasks,
  projects = [PROJECT_BIT],
  agentRuns = [],
  hierarchyMode = "explicit",
  selectedProjectId,
  searchQuery = "",
  needsHumanOnly = false,
  blockedOnly = false,
  awaitingApprovalOnly = false,
}: RenderOptions) {
  return render(
    <FeatureFlagsProvider mode="cloudflare">
      <TaskMentionsProvider projects={projects} tasks={tasks}>
        <TasksView
          tasks={tasks}
          projects={projects}
          agentRuns={agentRuns}
          hierarchyMode={hierarchyMode}
          isLoading={false}
          error={null}
          selectedProjectId={selectedProjectId}
          onSelectProject={vi.fn()}
          needsHumanOnly={needsHumanOnly}
          onNeedsHumanOnlyChange={vi.fn()}
          blockedOnly={blockedOnly}
          onBlockedOnlyChange={vi.fn()}
          awaitingApprovalOnly={awaitingApprovalOnly}
          onAwaitingApprovalOnlyChange={vi.fn()}
          onViewTaskChange={vi.fn()}
          onSaveTask={vi.fn()}
          onUpdateTask={vi.fn()}
          onCompleteTask={vi.fn()}
          onDeleteTask={vi.fn()}
          searchQuery={searchQuery}
        />
      </TaskMentionsProvider>
    </FeatureFlagsProvider>,
  );
}

describe("TasksView umbrella child visibility (#BIT-256)", () => {
  beforeEach(() => {
    MemoryStorage.install();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hides children of open umbrellas (including nested umbrellas) on board and list by default", async () => {
    const user = userEvent.setup();
    const topUmbrella = makeTask(1, { title: "Top umbrella", status: "in_progress" });
    const midUmbrella = makeTask(2, {
      title: "Nested umbrella",
      status: "in_progress",
      parentId: topUmbrella.id,
    });
    const leafChild = makeTask(3, {
      title: "Deep leaf child",
      status: "todo",
      parentId: midUmbrella.id,
    });
    const standalone = makeTask(4, { title: "Standalone task", status: "todo" });

    renderTasksView({ tasks: [topUmbrella, midUmbrella, leafChild, standalone] });

    // Board view hides nested children
    expect(screen.getByText("Top umbrella")).toBeInTheDocument();
    expect(screen.getByText("Standalone task")).toBeInTheDocument();
    expect(screen.queryByText("Nested umbrella")).not.toBeInTheDocument();
    expect(screen.queryByText("Deep leaf child")).not.toBeInTheDocument();

    // Switch to List view — still hidden
    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getByText("Top umbrella")).toBeInTheDocument();
    expect(screen.getByText("Standalone task")).toBeInTheDocument();
    expect(screen.queryByText("Nested umbrella")).not.toBeInTheDocument();
    expect(screen.queryByText("Deep leaf child")).not.toBeInTheDocument();
  });

  it("shows open children again when their parent is done or archived, with an 'in BIT-x' chip", () => {
    const finishedParent = makeTask(10, { title: "Done umbrella", status: "done" });
    const remainingChild = makeTask(11, {
      title: "Follow-up child",
      status: "todo",
      parentId: finishedParent.id,
    });

    renderTasksView({ tasks: [finishedParent, remainingChild] });

    expect(screen.getByText("Done umbrella")).toBeInTheDocument();
    expect(screen.getByText("Follow-up child")).toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-10");
  });

  it("does not bypass umbrella hiding when filtering by project alone", () => {
    const umbrella = makeTask(20, { title: "Project umbrella", status: "in_progress" });
    const child = makeTask(21, { title: "Project child", status: "todo", parentId: umbrella.id });
    const otherTask = makeTask(22, {
      title: "Other project task",
      projectId: PROJECT_OTHER.id,
    });

    renderTasksView({
      tasks: [umbrella, child, otherTask],
      projects: [PROJECT_BIT, PROJECT_OTHER],
      selectedProjectId: PROJECT_BIT.id,
    });

    expect(screen.getByText("Project umbrella")).toBeInTheDocument();
    expect(screen.queryByText("Project child")).not.toBeInTheDocument();
    expect(screen.queryByText("Other project task")).not.toBeInTheDocument();
  });

  it("toggles 'Show subtasks' on board and list, renders parent chips, and persists in localStorage", async () => {
    const user = userEvent.setup();
    const umbrella = makeTask(30, { title: "Parent epic", status: "in_progress" });
    const child = makeTask(31, { title: "Subtask child", status: "todo", parentId: umbrella.id });

    const { unmount } = renderTasksView({ tasks: [umbrella, child] });

    const toggle = screen.getByTestId("toggle-show-subtasks");
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByText("Subtask child")).not.toBeInTheDocument();

    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(window.localStorage.getItem(SHOW_SUBTASKS_STORAGE_KEY)).toBe("true");
    expect(screen.getByText("Subtask child")).toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-30");

    // List view also shows child with parent chip
    await user.click(screen.getByRole("button", { name: "List view" }));
    expect(screen.getByText("Subtask child")).toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-30");

    // Persists across remount
    unmount();
    renderTasksView({ tasks: [umbrella, child] });
    expect(screen.getByTestId("toggle-show-subtasks")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Subtask child")).toBeInTheDocument();
  });

  it("reveals matching children with 'in BIT-x' chips for search, priority, needs-you, blocked, approval, and feedback filters", async () => {
    const user = userEvent.setup();
    const umbrella = makeTask(40, { title: "Release umbrella", status: "in_progress", priority: "low" });
    const blocker = makeTask(41, { title: "Blocker task", status: "todo" });
    const urgentChild = makeTask(42, {
      title: "Urgent payment fix",
      status: "todo",
      priority: "urgent",
      parentId: umbrella.id,
    });
    const needsHumanChild = makeTask(43, {
      title: "Needs decision child",
      status: "in_progress",
      parentId: umbrella.id,
      needsHuman: "Approve copy",
    });
    const blockedChild = makeTask(44, {
      title: "Blocked child",
      status: "todo",
      parentId: umbrella.id,
      dependsOn: [blocker.id],
    });
    const feedbackChild = makeTask(45, {
      title: "Feedback child",
      status: "todo",
      parentId: umbrella.id,
      pendingApproval: true,
      labels: ["feedback"],
    });
    const tasks = [umbrella, blocker, urgentChild, needsHumanChild, blockedChild, feedbackChild];

    // 1. Default board hides all children, while toolbar counts still include hidden children
    const first = renderTasksView({ tasks });
    expect(screen.getByRole("button", { name: /Needs you \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Blocked \(1\)/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Awaiting approval \(1\)/ })).toBeInTheDocument();
    expect(screen.queryByText("Urgent payment fix")).not.toBeInTheDocument();
    first.unmount();

    // 2. Search filter reveals matching child with parent chip even when parent doesn't match
    const search = renderTasksView({ tasks, searchQuery: "payment" });
    expect(screen.getByText("Urgent payment fix")).toBeInTheDocument();
    expect(screen.queryByText("Release umbrella")).not.toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-40");
    search.unmount();

    // 3. Priority filter reveals matching child with parent chip
    const prio = renderTasksView({ tasks });
    await user.selectOptions(screen.getByLabelText("Priority:"), "urgent");
    expect(screen.getByText("Urgent payment fix")).toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-40");
    prio.unmount();

    // 4. Needs-you filter reveals matching child with parent chip
    const needs = renderTasksView({ tasks, needsHumanOnly: true });
    expect(screen.getByText("Needs decision child")).toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-40");
    needs.unmount();

    // 5. Blocked filter reveals matching child with parent chip
    const blocked = renderTasksView({ tasks, blockedOnly: true });
    expect(screen.getByText("Blocked child")).toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-40");
    blocked.unmount();

    // 6. Awaiting approval & Feedback filter reveals matching child with parent chip
    const approval = renderTasksView({ tasks, awaitingApprovalOnly: true });
    expect(screen.getByText("Feedback child")).toBeInTheDocument();
    expect(screen.getByTestId("parent-task-chip")).toHaveTextContent("in BIT-40");
    await user.click(screen.getByRole("button", { name: /Feedback \(1\)/ }));
    expect(screen.getByText("Feedback child")).toBeInTheDocument();
    approval.unmount();
  });

  it("hides nothing and omits the Show subtasks toggle in legacy hierarchy mode", () => {
    const umbrella = makeTask(50, { title: "Legacy umbrella", status: "in_progress" });
    const child = makeTask(51, { title: "Legacy child", status: "todo", parentId: umbrella.id });

    renderTasksView({ tasks: [umbrella, child], hierarchyMode: "legacy" });

    expect(screen.getByText("Legacy umbrella")).toBeInTheDocument();
    expect(screen.getByText("Legacy child")).toBeInTheDocument();
    expect(screen.queryByTestId("toggle-show-subtasks")).not.toBeInTheDocument();
  });

  it("shows umbrella roll-up progress and attention chips on board cards when children are hidden", () => {
    const umbrella = makeTask(60, { title: "Tracked umbrella", status: "in_progress" });
    const childRunning = makeTask(61, {
      title: "Running child",
      status: "in_progress",
      parentId: umbrella.id,
      needsHuman: "Check output",
    });
    const childPending = makeTask(62, {
      title: "Pending child",
      status: "todo",
      parentId: umbrella.id,
      pendingApproval: true,
    });
    const runs: AgentRun[] = [
      {
        id: "run-61",
        taskId: childRunning.id,
        t3ProjectId: PROJECT_BIT.id,
        threadId: "thread-61",
        state: "working",
        startedAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      },
    ];

    renderTasksView({ tasks: [umbrella, childRunning, childPending], agentRuns: runs });

    const card = screen.getByText("Tracked umbrella").closest("article");
    if (!card) throw new Error("Expected umbrella card");
    expect(within(card).getByTestId("umbrella-progress-badge")).toHaveTextContent("1 of 2 running");
    expect(within(card).getByTestId("umbrella-running-dot")).toBeInTheDocument();
    expect(within(card).getByTestId("umbrella-attention-needs-human")).toHaveTextContent("1 needs you");
    expect(within(card).getByTestId("umbrella-attention-pending-approval")).toHaveTextContent("1 awaiting approval");
  });
});
