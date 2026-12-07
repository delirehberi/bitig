import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchIdeaT3Threads,
  fetchProjectT3ThreadMessages,
  fetchProjectT3Threads,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3IdeasWorkspace,
  fetchT3ProjectMappings,
} from "../../services/t3";
import { MemoryStorage } from "../../test/notification-fixtures";
import { ConversationsPage } from "./ConversationsPage";
import { draft, message, PROJECT, THREAD } from "./helpers/drafts";

vi.mock("../../services/t3", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  fetchIdeaT3Threads: vi.fn(),
  fetchProjectT3ThreadMessages: vi.fn(),
  fetchProjectT3Threads: vi.fn(),
  fetchT3Capabilities: vi.fn(),
  fetchT3Connection: vi.fn(),
  fetchT3Hosts: vi.fn(),
  fetchT3IdeasWorkspace: vi.fn(),
  fetchT3ProjectMappings: vi.fn(),
}));

const NO_RELOAD = () => Promise.resolve();

describe("ConversationsPage drafted tasks (BIT-275)", () => {
  beforeEach(() => {
    MemoryStorage.install();
    window.history.replaceState(null, "", "/conversations");
    vi.mocked(fetchT3Connection).mockResolvedValue({ connected: true });
    vi.mocked(fetchT3Hosts).mockResolvedValue([]);
    vi.mocked(fetchT3IdeasWorkspace).mockResolvedValue(null);
    vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [], projectIds: [] });
    vi.mocked(fetchT3Capabilities).mockResolvedValue([]);
    vi.mocked(fetchT3ProjectMappings).mockResolvedValue([
      {
        projectId: PROJECT.id,
        t3ProjectId: THREAD.t3ProjectId,
        t3ProjectTitle: PROJECT.name,
        updatedAt: THREAD.updatedAt,
      },
    ]);
    vi.mocked(fetchProjectT3Threads).mockResolvedValue([THREAD]);
    vi.mocked(fetchProjectT3ThreadMessages).mockResolvedValue({
      thread: THREAD,
      messages: [message(0, "user", 0), message(1, "assistant", 5)],
      nextPosition: 1,
      hasMore: false,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("re-reads tasks and shows this conversation's drafts inline and in the details rail", async () => {
    const taskSource = {
      tasks: [draft(1, 2), draft(2, 3), draft(3, 3, { sourceThreadId: "another" })],
      updateTask: vi.fn(),
      resyncTasks: vi.fn(() => Promise.resolve()),
    };

    render(
      <ConversationsPage
        route={{ name: "project_conversations", projectKey: "BIT", threadId: THREAD.id }}
        projects={[PROJECT]}
        isProjectsLoading={false}
        taskSource={taskSource}
        onProjectsChanged={NO_RELOAD}
      />,
    );

    const inline = await screen.findByRole("region", { name: "Drafted tasks" });
    expect(within(inline).getAllByRole("article")).toHaveLength(2);
    const rail = screen.getByRole("list", { name: "Tasks from this conversation" });
    expect(within(rail).getAllByRole("listitem")).toHaveLength(2);
    expect(taskSource.resyncTasks).toHaveBeenCalled();
  });
});
