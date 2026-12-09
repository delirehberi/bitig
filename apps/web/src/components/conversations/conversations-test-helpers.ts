import { createElement } from "react";
import type { Project, ProjectT3Thread, T3ConnectionStatus, T3ModelCapability, T3ThreadMessage } from "@bitig/core";
import { render, type RenderResult } from "@testing-library/react";
import { vi } from "vitest";
import type { ConversationsRoute } from "../../routing/router";
import {
  fetchIdeaT3Threads,
  fetchProjectT3Threads,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3Hosts,
  fetchT3IdeasWorkspace,
  fetchT3ProjectMappings,
} from "../../services/t3";
import { MemoryStorage } from "../../test/notification-fixtures";
import { ConversationsPage } from "./ConversationsPage";

export const TIMESTAMP = "2026-11-03T10:00:00.000Z";
export const LATER = "2026-11-03T10:05:00.000Z";
export const THREAD_ID = "01940000-0000-7000-8000-0000000000aa";

export const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  description: "",
  kind: "hobby",
  key: "BIT",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

export const GARDEN: Project = {
  id: "01940000-0000-7000-8000-000000000002",
  name: "Garden",
  description: "",
  kind: "hobby",
  key: "GAR",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const CONNECTED: T3ConnectionStatus = { connected: true, expired: false };

const CAPABILITIES: T3ModelCapability[] = [
  {
    providerInstanceId: "claudeAgent",
    displayName: "Claude",
    model: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    options: [{ id: "effort", values: ["low", "medium", "high"], default: "medium" }],
  },
  { providerInstanceId: "codex", displayName: "Codex", model: "gpt-6-sol" },
];

export function makeThread(overrides: Partial<ProjectT3Thread> = {}): ProjectT3Thread {
  return {
    id: THREAD_ID,
    projectId: PROJECT.id,
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    title: "Check the environment",
    link: "https://t3.example/threads/thread-1",
    state: "finished",
    model: "claude-opus-5-5",
    workspaceStrategy: "root",
    startedAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

export function mockReady(threads: ProjectT3Thread[] = [], projects: Project[] = [PROJECT]): void {
  vi.mocked(fetchT3Connection).mockResolvedValue(CONNECTED);
  vi.mocked(fetchT3Hosts).mockResolvedValue([]);
  vi.mocked(fetchT3IdeasWorkspace).mockResolvedValue(null);
  vi.mocked(fetchIdeaT3Threads).mockResolvedValue({ threads: [], projectIds: [] });
  vi.mocked(fetchT3ProjectMappings).mockResolvedValue(
    projects.map((project) => ({
      projectId: project.id,
      t3ProjectId: `t3-${project.key ?? project.id}`,
      t3ProjectTitle: project.name,
      updatedAt: TIMESTAMP,
    })),
  );
  vi.mocked(fetchT3Capabilities).mockResolvedValue(CAPABILITIES);
  vi.mocked(fetchProjectT3Threads).mockImplementation((projectId) =>
    Promise.resolve(threads.filter((thread) => thread.projectId === projectId)),
  );
}

export const NO_RELOAD = () => Promise.resolve();

export const NO_TASKS = {
  tasks: [],
  updateTask: () => Promise.reject(new Error("no tasks in this test")),
  resyncTasks: () => Promise.resolve(),
};

export function renderPage(route: ConversationsRoute, projects: Project[] = [PROJECT]): RenderResult {
  return render(
    createElement(ConversationsPage, {
      route,
      projects,
      isProjectsLoading: false,
      taskSource: NO_TASKS,
      onProjectsChanged: NO_RELOAD,
    }),
  );
}

export const THREAD_ROUTE: ConversationsRoute = {
  name: "project_conversations",
  projectKey: "BIT",
  threadId: THREAD_ID,
};
export const ALL_ROUTE: ConversationsRoute = { name: "conversations" };

export function message(position: number, role: T3ThreadMessage["role"], text: string, truncated = false) {
  return { position, role, text, truncated, updatedAt: TIMESTAMP };
}

export function resetConversationsTestEnv(): void {
  vi.clearAllMocks();
  MemoryStorage.install();
  window.history.replaceState(null, "", "/conversations");
}

export function cleanupConversationsTestEnv(): void {
  vi.useRealTimers();
  vi.unstubAllGlobals();
}
