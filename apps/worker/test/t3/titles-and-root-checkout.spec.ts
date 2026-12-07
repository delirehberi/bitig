import type {
  AgentRun,
  Project,
  ProjectT3Thread,
  ProjectT3ThreadMessagesResponse,
  ProjectT3ThreadsResponse,
  Task,
} from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { T3_ORIGIN } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: auto-titles and root checkout guard", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("auto-titles after the first assistant reply, preserves manual renames, pins on top, and settles on archive (#BIT-273)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    mockState.launchThreadId = "thread-manage-1";
    const firstStartRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "Can you please help me investigate why D1 foreign keys fail during local migrations?",
      }),
    });
    expect(firstStartRes.status).toBe(201);
    const firstCreated = await firstStartRes.json<ProjectT3Thread>();
    expect(firstCreated.titleSource).toBe("auto");

    mockState.launchThreadId = "thread-manage-2";
    const secondStartRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "hi", mode: "planning" }),
    });
    expect(secondStartRes.status).toBe(201);

    // 1. First assistant reply on thread-manage-1 shortens its auto title to 3-6 words
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadItems = [
      {
        position: 1,
        type: "assistant_message",
        text: "I checked the D1 schema and found the migration drop order issue.",
        textTruncated: false,
        status: "completed",
      },
    ];
    const msgRes1 = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1/messages?after=0`);
    expect(msgRes1.status).toBe(200);
    const msgBody1 = await msgRes1.json<ProjectT3ThreadMessagesResponse>();
    expect(msgBody1.thread.title).toBe("Investigate why D1 foreign keys fail");
    expect(msgBody1.thread.titleSource).toBe("auto");

    // Greeting prompt on thread-manage-2 derives a readable short title from the first assistant reply
    mockState.threadItems = [
      {
        position: 1,
        type: "assistant_message",
        text: "Audit auth session cookie expiration across worker routes",
        textTruncated: false,
        status: "completed",
      },
    ];
    const msgRes2 = await request(`/api/t3/projects/${project.id}/threads/thread-manage-2/messages?after=0`);
    expect(msgRes2.status).toBe(200);
    expect((await msgRes2.json<ProjectT3ThreadMessagesResponse>()).thread.title).toBe(
      "Audit auth session cookie expiration across",
    );

    // 2. Validation rejects empty PATCH payload
    expect(
      (
        await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(400);

    // 3. Manual rename + pin sets titleSource = "manual", puts pinned thread on top, and resists auto-title overwrite
    const renamePinRes = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "  D1 foreign key audit  ", pinned: true }),
    });
    expect(renamePinRes.status).toBe(200);
    const renamedPinned = await renamePinRes.json<ProjectT3Thread>();
    expect(renamedPinned.title).toBe("D1 foreign key audit");
    expect(renamedPinned.titleSource).toBe("manual");
    expect(renamedPinned.pinnedAt).toBeTruthy();

    mockState.threadItems = [
      {
        position: 2,
        type: "assistant_message",
        text: "Another assistant message that must never overwrite a manual title.",
        textTruncated: false,
        status: "completed",
      },
    ];
    const afterManualMsg = await (
      await request(`/api/t3/projects/${project.id}/threads/thread-manage-1/messages?after=1`)
    ).json<ProjectT3ThreadMessagesResponse>();
    expect(afterManualMsg.thread.title).toBe("D1 foreign key audit");
    expect(afterManualMsg.thread.titleSource).toBe("manual");

    mockState.threadList = [
      {
        threadId: "thread-manage-1",
        projectId: "t3-proj-bitig",
        status: "completed",
        activeRunId: null,
        settled: false,
      },
      {
        threadId: "thread-manage-2",
        projectId: "t3-proj-bitig",
        status: "completed",
        activeRunId: null,
        settled: false,
      },
    ];
    const listedBeforeArchive = await (
      await request(`/api/t3/projects/${project.id}/threads`)
    ).json<ProjectT3ThreadsResponse>();
    expect(listedBeforeArchive.threads.map((t) => t.threadId)).toEqual(["thread-manage-1", "thread-manage-2"]);

    // 4. Archiving an active thread interrupts + settles it on T3 (#BIT-142 flow) and hides it from the default list
    mockState.toolCalls = [];
    mockState.threadList = [];
    mockState.threadStatus = "running";
    mockState.activeRunId = "run-live";
    mockState.recentRunStatus = "running";
    const archiveRes = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: true }),
    });
    expect(archiveRes.status).toBe(200);
    const archivedThread = await archiveRes.json<ProjectT3Thread>();
    expect(archivedThread.archivedAt).toBeTruthy();
    expect(archivedThread.pinnedAt).toBeUndefined();
    expect(archivedThread.state).toBe("stopped");
    const settleActions = mockState.toolCalls.filter(
      (c) => c.name === "t3_thread_interrupt" || c.name === "t3_thread_organize",
    );
    expect(settleActions).toEqual([
      { name: "t3_thread_interrupt", arguments: { threadId: "thread-manage-1", stop: true } },
      { name: "t3_thread_organize", arguments: { action: "settle", threadId: "thread-manage-1" } },
    ]);

    mockState.threadList = [
      {
        threadId: "thread-manage-2",
        projectId: "t3-proj-bitig",
        status: "completed",
        activeRunId: null,
        settled: false,
      },
    ];
    const defaultListAfterArchive = await (
      await request(`/api/t3/projects/${project.id}/threads`)
    ).json<ProjectT3ThreadsResponse>();
    expect(defaultListAfterArchive.threads.map((t) => t.threadId)).toEqual(["thread-manage-2"]);

    const archivedList = await (
      await request(`/api/t3/projects/${project.id}/threads?includeArchived=true`)
    ).json<ProjectT3ThreadsResponse>();
    expect(archivedList.threads.map((t) => t.threadId)).toEqual(["thread-manage-2", "thread-manage-1"]);

    // 5. Unarchiving restores it to the default list without calling settle again
    mockState.toolCalls = [];
    const unarchiveRes = await request(`/api/t3/projects/${project.id}/threads/thread-manage-1`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: false }),
    });
    expect(unarchiveRes.status).toBe(200);
    expect((await unarchiveRes.json<ProjectT3Thread>()).archivedAt).toBeUndefined();
    expect(mockState.toolCalls).toHaveLength(0);

    const restoredList = await (
      await request(`/api/t3/projects/${project.id}/threads`)
    ).json<ProjectT3ThreadsResponse>();
    expect(restoredList.threads.map((t) => t.threadId)).toEqual(["thread-manage-2", "thread-manage-1"]);
  });

  it("refuses a root-checkout launch while another task's root session is active in the same T3 project (#BIT-134)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Bitig", key: "BIT" }),
      })
    ).json<Project>();
    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });

    async function createTask(title: string): Promise<Task> {
      const res = await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title }),
      });
      return res.json<Task>();
    }
    function launch(taskId: string, workspaceStrategy: "root" | "worktree"): Promise<Response> {
      return request(`/api/tasks/${taskId}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy }),
      });
    }
    async function storedRunState(taskId: string): Promise<string | null> {
      return env.DB.prepare("SELECT state FROM agent_runs WHERE task_id = ?").bind(taskId).first<string>("state");
    }
    const launchCount = (): number => mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").length;

    const rootTask = await createTask("Edits the root checkout");
    const secondRootTask = await createTask("Also wants the root checkout");
    const isolatedTask = await createTask("Runs in its own worktree");

    // 1. The first root launch has nothing to collide with, so T3 is not even asked for its threads.
    mockState.launchThreadId = "thread-root-1";
    expect((await launch(rootTask.id, "root")).status).toBe(201);
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_list")).toBe(false);

    // 2. A second root launch is refused while T3 reports the first thread as running.
    mockState.threadList = [
      { threadId: "thread-root-1", projectId: "t3-proj-bitig", status: "running", activeRunId: "run-1" },
    ];
    const launchesBefore = launchCount();
    const busyRes = await launch(secondRootTask.id, "root");
    expect(busyRes.status).toBe(409);
    const busyBody = await busyRes.json<{
      error: string;
      message: string;
      session: { threadId: string; state: string; taskId?: string; taskCode?: string; title?: string; link?: string };
    }>();
    expect(busyBody.error).toBe("workspace_busy");
    expect(busyBody.message).toContain("BIT-1");
    expect(busyBody.session).toEqual({
      threadId: "thread-root-1",
      state: "working",
      taskId: rootTask.id,
      taskCode: "BIT-1",
      title: "Edits the root checkout",
      link: `${T3_ORIGIN}/threads/thread-root-1`,
    });
    expect(launchCount()).toBe(launchesBefore);
    expect(mockState.toolCalls.findLast((c) => c.name === "t3_thread_list")?.arguments).toMatchObject({
      allProjects: false,
      projectId: "t3-proj-bitig",
    });
    const refusedTask = await (await request(`/api/tasks/${secondRootTask.id}`)).json<Task>();
    expect(refusedTask.status).toBe("todo");
    expect(await storedRunState(secondRootTask.id)).toBeNull();

    // 3. An isolated worktree launch is never blocked by a root session.
    mockState.launchThreadId = "thread-worktree-1";
    expect((await launch(isolatedTask.id, "worktree")).status).toBe(201);

    // 4. Once T3 reports the root thread as completed, the stale "working" run no longer blocks,
    //    is saved as finished, and an active worktree session does not count as a root conflict.
    mockState.threadList = [
      { threadId: "thread-root-1", projectId: "t3-proj-bitig", status: "completed", activeRunId: null, settled: true },
      { threadId: "thread-worktree-1", projectId: "t3-proj-bitig", status: "running", activeRunId: "run-2" },
    ];
    expect(await storedRunState(rootTask.id)).toBe("working");
    mockState.launchThreadId = "thread-root-2";
    const freedRes = await launch(secondRootTask.id, "root");
    expect(freedRes.status).toBe(201);
    expect((await freedRes.json<{ run: AgentRun }>()).run.workspaceStrategy).toBe("root");
    expect(await storedRunState(rootTask.id)).toBe("finished");
  });
});
