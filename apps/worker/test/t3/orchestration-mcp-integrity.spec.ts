import { formatTaskCode, type AgentRun, type Project, type Task, type T3ThreadListItem } from "@bitig/core";
import { describe, expect, it } from "vitest";
import type { LiveHosts } from "../../src/t3/service/live-hosts";
import {
  findUntrackedSameTaskHelpers,
  titleLooksLikeSameTaskHelper,
  UNTRACKED_SAME_TASK_HELPER_MARKER,
} from "../../src/t3/service/orchestration-integrity";
import { T3_ORIGIN } from "./helpers/constants";
import { createT3TestContext, type T3TestContext } from "./helpers/context";

function liveHosts(hostId: string, threads: T3ThreadListItem[]): LiveHosts {
  return {
    byId: new Map([[hostId, { mcpClient: {} as never, threadsById: new Map(threads.map((t) => [t.threadId, t])) }]]),
    errors: [],
    webLinkTemplates: new Map(),
  };
}

describe("same-task helper classifier (#BIT-438)", () => {
  it("matches ticket prefixes and continue patterns", () => {
    expect(titleLooksLikeSameTaskHelper("BIT-438 Refuse helpers", "BIT-438")).toBe(true);
    expect(titleLooksLikeSameTaskHelper("Work on #BIT-438", "BIT-438")).toBe(true);
    expect(titleLooksLikeSameTaskHelper("BIT-438 continue checkpoint", "BIT-438")).toBe(true);
    expect(titleLooksLikeSameTaskHelper("BIT-439 other task", "BIT-438")).toBe(false);
    expect(titleLooksLikeSameTaskHelper("Ad-hoc refactor", "BIT-438")).toBe(false);
  });

  it("ignores the tracked thread and other tracked runs", () => {
    const hostId = "host-a";
    const run: AgentRun = {
      id: "run-1",
      taskId: "task-1",
      threadId: "thread-tracked",
      hostId,
      t3ProjectId: "t3-proj",
      state: "working",
      startedAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const childRun: AgentRun = {
      ...run,
      id: "run-2",
      taskId: "task-2",
      threadId: "thread-child",
    };
    const threads: T3ThreadListItem[] = [
      { threadId: "thread-tracked", status: "running", title: "BIT-438 Umbrella" },
      { threadId: "thread-child", status: "running", title: "BIT-439 Child" },
      { threadId: "thread-helper", status: "running", title: "BIT-438 continue without MCP" },
    ];
    const matches = findUntrackedSameTaskHelpers(run, "BIT-438", liveHosts(hostId, threads), [run, childRun]);
    expect(matches).toEqual([{ hostId, threadId: "thread-helper", title: "BIT-438 continue without MCP" }]);
  });
});

describe("T3 Code integration: refuse untracked same-task helpers (#BIT-438)", () => {
  it("sets needsHuman when a tracked run shares the host with a matching untracked thread", async () => {
    const context: T3TestContext = await createT3TestContext();
    await context.connectT3Host();
    const project = await (
      await context.request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await context.request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    const task = await (
      await context.request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "MCP integrity task" }),
      })
    ).json<Task>();

    await context.request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });

    const code = formatTaskCode(project.key ?? "BIT", task.number ?? 1);
    context.mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        title: `${code} MCP integrity task`,
        link: `${T3_ORIGIN}/threads/thread-abc-123`,
        status: "running",
        updatedAt: "2026-11-02T21:40:00Z",
      },
      {
        threadId: "thread-helper",
        projectId: "t3-proj-bitig",
        title: `${code} continue without Bitig MCP`,
        link: `${T3_ORIGIN}/threads/thread-helper`,
        status: "running",
        updatedAt: "2026-11-02T21:41:00Z",
      },
    ];

    expect((await context.request("/api/t3/runs")).status).toBe(200);

    const stored = await (await context.request(`/api/tasks/${task.id}`)).json<Task>();
    expect(stored.needsHuman).toContain(UNTRACKED_SAME_TASK_HELPER_MARKER);
    expect(stored.needsHuman).toContain(code);

    const comments = await (await context.request(`/api/tasks/${task.id}/comments`)).json<{ body: string }[]>();
    expect(comments.some((comment) => comment.body.includes(UNTRACKED_SAME_TASK_HELPER_MARKER))).toBe(true);

    await context.request("/api/t3/runs");
    const after = await (await context.request(`/api/tasks/${task.id}/comments`)).json<{ body: string }[]>();
    expect(after.filter((comment) => comment.body.includes(UNTRACKED_SAME_TASK_HELPER_MARKER))).toHaveLength(1);
  });
});
