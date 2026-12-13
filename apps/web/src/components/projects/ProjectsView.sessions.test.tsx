import type { AgentRun, Project, Task } from "@bitig/core";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { ProjectsView } from "./ProjectsView";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

const PROJECT_PAID: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Alpha SaaS",
  description: "Paid product",
  kind: "paid",
  key: "ALP",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const PROJECT_OSS: Project = {
  id: "01940000-0000-7000-8000-000000000002",
  name: "Beta CLI",
  description: "Open-source CLI",
  kind: "open_source",
  key: "BET",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const PROJECT_PERSONAL: Project = {
  id: "01940000-0000-7000-8000-000000000003",
  name: "Gamma Notes",
  description: "Personal notes",
  kind: "personal",
  key: "GAM",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const PROJECTS: Project[] = [PROJECT_PAID, PROJECT_OSS, PROJECT_PERSONAL];

const TASKS: Task[] = [
  {
    id: "01940000-0000-7000-8000-000000000011",
    projectId: PROJECT_PAID.id,
    title: "Configure billing",
    description: "",
    status: "todo",
    needsHuman: "Approve Stripe plan",
    number: 1,
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  },
  {
    id: "01940000-0000-7000-8000-000000000012",
    projectId: PROJECT_OSS.id,
    title: "Publish npm package",
    description: "",
    status: "done",
    number: 2,
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  },
];

const APPROVAL_AND_FINISHED_RUNS: AgentRun[] = [
  {
    id: "01940000-0000-7000-8000-000000000091",
    taskId: "01940000-0000-7000-8000-000000000011",
    t3ProjectId: "t3-alpha",
    threadId: "thread-alpha-1",
    link: "<https://t3.example.test/threads/thread-alpha-1>",
    state: "waiting_for_approval",
    model: "claude-opus-4-7",
    startedAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  },
  {
    id: "01940000-0000-7000-8000-000000000092",
    taskId: "01940000-0000-7000-8000-000000000012",
    t3ProjectId: "t3-beta",
    threadId: "thread-beta-1",
    state: "finished",
    startedAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
  },
];

describe("ProjectsView T3 sessions and planning links", () => {
  it("shows active T3 sessions (working and waiting_for_approval) on project cards and filters by T3 session state", async () => {
    const user = userEvent.setup();
    render(
      <ProjectsView
        projects={PROJECTS}
        tasks={TASKS}
        isLoading={false}
        error={null}
        onCreateProject={vi.fn()}
        onUpdateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onSelectProject={vi.fn()}
        searchQuery=""
        agentRuns={APPROVAL_AND_FINISHED_RUNS}
      />,
    );

    const alphaSessions = screen.getByTestId(`project-t3-sessions-${PROJECT_PAID.id}`);
    expect(within(alphaSessions).getByText("Active T3 session")).toBeInTheDocument();
    expect(within(alphaSessions).getByText("ALP-1")).toBeInTheDocument();
    expect(within(alphaSessions).getByText("Configure billing")).toBeInTheDocument();
    expect(within(alphaSessions).getByText(/waiting for approval · claude-opus-4-7/)).toBeInTheDocument();
    expect(within(alphaSessions).getByRole("link", { name: "Open ALP-1 in T3" })).toHaveAttribute(
      "href",
      "https://t3.example.test/threads/thread-alpha-1",
    );

    expect(screen.queryByTestId(`project-t3-sessions-${PROJECT_OSS.id}`)).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/t3:/i), "active");
    expect(screen.getByRole("link", { name: "Alpha SaaS" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Beta CLI" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Gamma Notes" })).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/t3:/i), "idle");
    expect(screen.queryByRole("link", { name: "Alpha SaaS" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Beta CLI" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Gamma Notes" })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/t3:/i), "");
    const alphaLink = screen.getByRole("link", { name: "Alpha SaaS" });
    expect(alphaLink).toHaveAttribute("href", "/projects/ALP");
    const restoredSessions = screen.getByTestId(`project-t3-sessions-${PROJECT_PAID.id}`);
    expect(within(restoredSessions).getByText("Configure billing")).toBeInTheDocument();
    expect(within(restoredSessions).getByText(/waiting for approval · claude-opus-4-7/)).toBeInTheDocument();
  });

  it("fetches /api/t3/runs on mount and updates live when agent_run.updated realtime events arrive", async () => {
    const initialRun: AgentRun = {
      id: "01940000-0000-7000-8000-000000000093",
      taskId: "01940000-0000-7000-8000-000000000011",
      t3ProjectId: "t3-alpha",
      threadId: "thread-alpha-live",
      state: "working",
      model: "gemini-4-argon",
      startedAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    };

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(() =>
        Promise.resolve(
          Response.json({
            runs: [initialRun],
            activeSessions: [
              {
                threadId: "thread-gamma-direct",
                projectId: PROJECT_PERSONAL.id,
                t3ProjectId: "t3-gamma",
                state: "working",
                title: "Ad-hoc Gamma session",
              },
            ],
          }),
        ),
      ),
    );

    render(
      <ProjectsView
        projects={PROJECTS}
        tasks={TASKS}
        isLoading={false}
        error={null}
        onCreateProject={vi.fn()}
        onUpdateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onSelectProject={vi.fn()}
        searchQuery=""
      />,
    );

    const alphaSessions = await screen.findByTestId(`project-t3-sessions-${PROJECT_PAID.id}`);
    expect(within(alphaSessions).getByText(/working · gemini-4-argon/)).toBeInTheDocument();

    const gammaSessions = await screen.findByTestId(`project-t3-sessions-${PROJECT_PERSONAL.id}`);
    expect(within(gammaSessions).getByText("Ad-hoc Gamma session")).toBeInTheDocument();

    act(() => {
      dispatchRealtimeEvent({
        type: "agent_run.updated",
        run: { ...initialRun, state: "finished" },
      });
    });

    expect(screen.queryByTestId(`project-t3-sessions-${PROJECT_PAID.id}`)).not.toBeInTheDocument();
  });

  it("displays the child task code and thread link when a project session is waiting_subagent (#BIT-141)", () => {
    const childTask: Task = {
      id: "01940000-0000-7000-8000-000000000015",
      projectId: PROJECT_PAID.id,
      title: "Stripe webhook handler",
      description: "",
      status: "in_progress",
      number: 5,
      isPublic: false,
      createdAt: TIMESTAMP,
      updatedAt: TIMESTAMP,
    };
    const runs: AgentRun[] = [
      {
        id: "01940000-0000-7000-8000-000000000095",
        taskId: "01940000-0000-7000-8000-000000000011",
        t3ProjectId: "t3-alpha",
        threadId: "thread-alpha-umbrella",
        state: "waiting_subagent",
        waitingForTaskId: childTask.id,
        startedAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      },
      {
        id: "01940000-0000-7000-8000-000000000096",
        taskId: childTask.id,
        t3ProjectId: "t3-alpha",
        threadId: "thread-alpha-child",
        link: "https://t3.example.test/threads/thread-alpha-child",
        state: "working",
        startedAt: TIMESTAMP,
        updatedAt: TIMESTAMP,
      },
    ];

    render(
      <ProjectsView
        projects={PROJECTS}
        tasks={[...TASKS, childTask]}
        isLoading={false}
        error={null}
        onCreateProject={vi.fn()}
        onUpdateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onSelectProject={vi.fn()}
        searchQuery=""
        agentRuns={runs}
      />,
    );

    const alphaSessions = screen.getByTestId(`project-t3-sessions-${PROJECT_PAID.id}`);
    expect(within(alphaSessions).getByText("waiting for subagent")).toBeInTheDocument();
    expect(within(alphaSessions).getByRole("link", { name: "#ALP-5" })).toHaveAttribute(
      "href",
      expect.stringContaining("task=ALP-5"),
    );
    expect(within(alphaSessions).getAllByRole("link", { name: "Open ALP-5 in T3" })[0]).toHaveAttribute(
      "href",
      "https://t3.example.test/threads/thread-alpha-child",
    );
  });

  it("links Discuss on active project cards to a new planning conversation for that project (#BIT-274)", async () => {
    const user = userEvent.setup();
    const archivedProject: Project = { ...PROJECT_PERSONAL, archived: true };
    window.history.replaceState(null, "", "/projects");

    render(
      <ProjectsView
        projects={[PROJECT_PAID, PROJECT_OSS, archivedProject]}
        tasks={TASKS}
        isLoading={false}
        error={null}
        onCreateProject={vi.fn()}
        onUpdateProject={vi.fn()}
        onDeleteProject={vi.fn()}
        onSelectProject={vi.fn()}
        searchQuery=""
        agentRuns={[]}
      />,
    );

    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(2);
    const [alphaCard, betaCard] = cards;
    if (!alphaCard || !betaCard) {
      throw new Error("expected two active project cards");
    }
    expect(within(alphaCard).getByRole("link", { name: "Discuss" })).toHaveAttribute(
      "href",
      "/projects/ALP/conversations?new=1",
    );
    expect(within(betaCard).getByRole("link", { name: "Discuss" })).toHaveAttribute(
      "href",
      "/projects/BET/conversations?new=1",
    );

    await user.click(within(alphaCard).getByRole("link", { name: "Discuss" }));
    expect(`${window.location.pathname}${window.location.search}`).toBe("/projects/ALP/conversations?new=1");

    await user.click(screen.getByRole("button", { name: /archived \(1\)/i }));
    const archivedCard = screen.getByRole("article");
    expect(within(archivedCard).queryByRole("link", { name: "Discuss" })).not.toBeInTheDocument();
  });
});
