import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ProjectProposal, ProjectT3Thread } from "@bitig/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createProjectFromConversation,
  fetchIdeaT3Threads,
  fetchProjectT3Threads,
  fetchProjectT3ThreadMessages,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3IdeasWorkspace,
  fetchT3ProjectMappings,
  requestProjectDraft,
  startIdeaT3Thread,
} from "../../services/t3";
import { MemoryStorage } from "../../test/notification-fixtures";
import { ConversationsPage } from "./ConversationsPage";
import { PROJECT, THREAD } from "./helpers/drafts";

vi.mock("../../services/t3", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  createProjectFromConversation: vi.fn(),
  fetchIdeaT3Threads: vi.fn(),
  fetchProjectT3Threads: vi.fn(),
  fetchProjectT3ThreadMessages: vi.fn(),
  fetchT3Capabilities: vi.fn(),
  fetchT3Connection: vi.fn(),
  fetchT3Hosts: vi.fn(),
  fetchT3IdeasWorkspace: vi.fn(),
  fetchT3ProjectMappings: vi.fn(),
  requestProjectDraft: vi.fn(),
  startIdeaT3Thread: vi.fn(),
}));

const IDEA: ProjectT3Thread = {
  id: "01940000-0000-7000-8000-0000000000c1",
  hostId: "host-1",
  t3ProjectId: "t3-ideas",
  threadId: "idea-thread",
  title: "A habit tracker",
  state: "finished",
  workspaceStrategy: "root",
  mode: "planning",
  startedAt: "2026-11-03T10:00:00.000Z",
  updatedAt: "2026-11-03T10:30:00.000Z",
};

const PROPOSAL: ProjectProposal = {
  name: "Habit Tracker",
  key: "HAB",
  kind: "personal",
  description: "Track daily habits.",
  tasks: [
    { title: "Sketch the data model", description: "" },
    { title: "Build the daily view", description: "" },
  ],
};

const NO_TASKS = {
  tasks: [],
  updateTask: () => Promise.reject(new Error("no tasks in this test")),
  resyncTasks: vi.fn(() => Promise.resolve()),
};

function renderIdeas(onProjectsChanged = vi.fn(() => Promise.resolve())) {
  render(
    <ConversationsPage
      route={{ name: "conversations", threadId: IDEA.id }}
      projects={[PROJECT]}
      isProjectsLoading={false}
      taskSource={NO_TASKS}
      onProjectsChanged={onProjectsChanged}
    />,
  );
  return onProjectsChanged;
}

describe("conversations without a project (BIT-277)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    MemoryStorage.install();
    window.history.replaceState(null, "", `/conversations/${IDEA.id}`);
    vi.mocked(fetchT3Connection).mockResolvedValue({ connected: true });
    vi.mocked(fetchT3Hosts).mockResolvedValue([]);
    vi.mocked(fetchT3Capabilities).mockResolvedValue([]);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([]);
    vi.mocked(fetchT3IdeasWorkspace).mockResolvedValue({
      hostId: "host-1",
      t3ProjectId: "t3-ideas",
      t3ProjectTitle: "bitig-ideas",
      updatedAt: IDEA.updatedAt,
    });
    vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [IDEA], projectIds: [] });
    vi.mocked(fetchProjectT3Threads).mockResolvedValue([]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: IDEA,
      messages: [],
      nextPosition: 0,
      hasMore: false,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("lists an idea with a No project chip and offers no Distill", async () => {
    renderIdeas();

    const list = await screen.findByRole("list", { name: "Conversation list" });
    expect(within(list).getByText("No project")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Draft project" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Distill" })).not.toBeInTheDocument();
  });

  it("asks the agent for a draft and shows that it is drafting", async () => {
    const user = userEvent.setup();
    const drafting = { ...IDEA, proposalRequestedAt: "2026-11-03T11:00:00.000Z" };
    vi.mocked(requestProjectDraft).mockResolvedValue(drafting);
    renderIdeas();

    await user.click(await screen.findByRole("button", { name: "Draft project" }));
    expect(requestProjectDraft).toHaveBeenCalledWith("idea-thread", "host-1");
    expect(await screen.findByText("The agent is drafting a project from this conversation…")).toBeInTheDocument();
  });

  it("shows the agent's draft in a form and creates the project with the edits", async () => {
    const user = userEvent.setup();
    const proposed = { ...IDEA, projectProposal: PROPOSAL };
    vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [proposed], projectIds: [] });
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: proposed,
      messages: [],
      nextPosition: 0,
      hasMore: false,
    });
    const moved = { ...IDEA, projectId: PROJECT.id };
    vi.mocked(createProjectFromConversation).mockResolvedValue({ project: PROJECT, thread: moved });
    const onProjectsChanged = renderIdeas();

    const form = await screen.findByRole("form", { name: "Create project from this conversation" });
    expect(within(form).getByLabelText("Name")).toHaveValue("Habit Tracker");
    expect(within(form).getByLabelText("Key")).toHaveValue("HAB");
    await user.clear(within(form).getByLabelText("Name"));
    await user.type(within(form).getByLabelText("Name"), "Habits");
    await user.click(within(form).getByRole("button", { name: "Remove task 2" }));
    await user.click(within(form).getByRole("button", { name: "Create project" }));

    expect(createProjectFromConversation).toHaveBeenCalledWith(
      "idea-thread",
      {
        name: "Habits",
        key: "HAB",
        kind: "personal",
        description: "Track daily habits.",
        tasks: [{ title: "Sketch the data model", description: "" }],
      },
      "host-1",
    );
    expect(onProjectsChanged).toHaveBeenCalled();
    expect(NO_TASKS.resyncTasks).toHaveBeenCalled();
    expect(window.location.pathname).toBe(`/projects/BIT/conversations/${IDEA.id}`);
  });

  it("starts a conversation without a project in the ideas workspace", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/conversations");
    vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [], projectIds: [] });
    vi.mocked(fetchProjectT3Threads).mockResolvedValue([THREAD]);
    vi.mocked(startIdeaT3Thread).mockResolvedValue(IDEA);
    render(
      <ConversationsPage
        route={{ name: "conversations" }}
        projects={[PROJECT]}
        isProjectsLoading={false}
        taskSource={NO_TASKS}
        onProjectsChanged={() => Promise.resolve()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "New conversation" }));
    await user.selectOptions(screen.getByLabelText("Project"), "No project (just an idea)");
    await user.type(screen.getByLabelText("First message of the new conversation"), "A habit tracker");
    await user.click(screen.getByRole("button", { name: "Start conversation" }));

    expect(startIdeaT3Thread).toHaveBeenCalledWith({ prompt: "A habit tracker" });
    expect(window.location.pathname).toBe(`/conversations/${IDEA.id}`);
  });

  it("blocks starting an idea until an ideas workspace is set", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", "/conversations");
    vi.mocked(fetchT3IdeasWorkspace).mockResolvedValue(null);
    vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [], projectIds: [] });
    render(
      <ConversationsPage
        route={{ name: "conversations" }}
        projects={[]}
        isProjectsLoading={false}
        taskSource={NO_TASKS}
        onProjectsChanged={() => Promise.resolve()}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "New conversation" }));
    expect(screen.getByRole("button", { name: "Start conversation" })).toBeDisabled();
    expect(screen.getByText(/choose an ideas workspace in Settings/)).toBeInTheDocument();
  });
});
