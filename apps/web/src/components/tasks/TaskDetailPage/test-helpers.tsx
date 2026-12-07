import {
  InMemoryStorage,
  type AgentRun,
  type AgentRunState,
  type Project,
  type T3ModelCapability,
  type Task,
} from "@bitig/core";
import { render, type RenderResult } from "@testing-library/react";
import { vi, type Mock } from "vitest";
import { FeatureFlagsProvider } from "../../../domain/feature-context";
import { TaskMentionsProvider } from "../../../domain/task-mentions-context";
import * as t3Service from "../../../services/t3";
import { TaskDetailPage } from "../TaskDetailPage";

const CAPABILITIES: T3ModelCapability[] = [
  {
    providerInstanceId: "claudeAgent",
    displayName: "Claude",
    model: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    options: [
      { id: "effort", values: ["low", "medium", "high"], default: "medium" },
      { id: "fastMode", values: [false, true] },
    ],
  },
  {
    providerInstanceId: "codex",
    displayName: "Codex",
    model: "gpt-5.4",
    options: [{ id: "reasoningEffort", values: ["low", "high"], default: "low" }],
  },
];

export function makeRun(
  taskId: string,
  state: AgentRunState,
  overrides: Partial<AgentRun> = {},
): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000099",
    taskId,
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    state,
    model: "gpt-5.4",
    link: "https://t3.example.test/threads/thread-1",
    startedAt: "2026-11-07T10:05:00.000Z",
    updatedAt: "2026-11-07T10:25:00.000Z",
    ...overrides,
  };
}

export interface TaskDetailPageFixture {
  readonly storage: InMemoryStorage;
  readonly project: Project;
  readonly task: Task;
}

function mockDefaultT3Services(projectId: string, taskId: string) {
  vi.spyOn(t3Service, "fetchT3Connection").mockResolvedValue({
    connected: true,
  });
  vi.spyOn(t3Service, "fetchT3ProjectMappings").mockResolvedValue([
    {
      projectId,
      t3ProjectId: "t3-proj",
      t3ProjectTitle: "Bitig",
      updatedAt: "2026-11-07T10:00:00.000Z",
    },
  ]);
  vi.spyOn(t3Service, "fetchTaskT3Run").mockResolvedValue({
    run: null,
    pendingQuestions: [],
  });
  vi.spyOn(t3Service, "fetchT3Runs").mockResolvedValue({ runs: [] });
  vi.spyOn(t3Service, "fetchT3Capabilities").mockResolvedValue(CAPABILITIES);
  vi.spyOn(t3Service, "replyToTaskT3Run").mockResolvedValue({
    run: makeRun(taskId, "working"),
    comment: {
      id: "01940000-0000-7000-8000-0000000000c9",
      taskId,
      body: "Replied to agent",
      authorType: "human",
      createdAt: "2026-11-07T10:30:00.000Z",
    },
  });
}

export async function setupTaskDetailPageFixture(): Promise<TaskDetailPageFixture> {
  window.history.replaceState(null, "", "/tasks/BIT-168");
  vi.restoreAllMocks();
  const storage = new InMemoryStorage();
  const project = await storage.createProject({ name: "Bitig", key: "BIT" });
  const task = await storage.saveTask({
    projectId: project.id,
    title: "Add a full-page task detail view",
    description: "The task detail modal has outgrown a dialog.",
    priority: "high",
    status: "in_progress",
    checklist: [
      { text: "Add the task page route", done: true },
      { text: "Page shell and side rail", done: false },
    ],
  });
  mockDefaultT3Services(project.id, task.id);
  return { storage, project, task };
}

export type PageHandlerMocks = Record<
  | "onEdit"
  | "onDelete"
  | "onComplete"
  | "onStatusChange"
  | "onArchive"
  | "onMoveToBacklog"
  | "onChecklistChange"
  | "onNeedsHumanResolve"
  | "onApprove",
  Mock
>;

function createPageHandlers(): PageHandlerMocks {
  return {
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onComplete: vi.fn(),
    onStatusChange: vi.fn(),
    onArchive: vi.fn(),
    onMoveToBacklog: vi.fn(),
    onChecklistChange: vi.fn().mockResolvedValue(undefined),
    onNeedsHumanResolve: vi.fn(),
    onApprove: vi.fn(),
  };
}

export function renderTaskDetailPage(
  fixture: TaskDetailPageFixture,
  overrides: Partial<React.ComponentProps<typeof TaskDetailPage>> = {},
  customTask?: Task,
): RenderResult & PageHandlerMocks {
  const activeTask = customTask ?? fixture.task;
  const handlers = createPageHandlers();

  const utils = render(
    <FeatureFlagsProvider mode="cloudflare">
      <TaskMentionsProvider projects={[fixture.project]} tasks={[activeTask]}>
        <TaskDetailPage
          task={activeTask}
          projects={[fixture.project]}
          storage={fixture.storage}
          {...handlers}
          {...overrides}
        />
      </TaskMentionsProvider>
    </FeatureFlagsProvider>,
  );

  return { ...utils, ...handlers };
}
