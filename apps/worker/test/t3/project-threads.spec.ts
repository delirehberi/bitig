import type { Project, ProjectT3Thread, ProjectT3ThreadsResponse, T3RunsLiveResponse } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: project-level threads", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("starts, lists, and messages project-level T3 threads without a task (BIT-127)", async () => {
    const createProject = async (name: string, key: string): Promise<Project> =>
      (
        await request("/api/projects", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, key }),
        })
      ).json<Project>();
    const mapProject = (projectId: string): Promise<Response> =>
      request(`/api/t3/mappings/${projectId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
      });
    const startThread = (projectId: string, payload: Record<string, unknown>): Promise<Response> =>
      request(`/api/t3/projects/${projectId}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
    const sendMessage = (projectId: string, threadId: string, payload: Record<string, unknown>): Promise<Response> =>
      request(`/api/t3/projects/${projectId}/threads/${threadId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

    const project = await createProject("Bitig", "BIT");
    const other = await createProject("Other", "OTH");

    // Not connected yet: refused before T3 is called
    await mapProject(project.id);
    expect((await startThread(project.id, { prompt: "Check node" })).status).toBe(400);
    await connectT3Host();
    expect((await mapProject(project.id)).status).toBe(200);

    // Unknown project, invalid input, and an unmapped project are refused
    expect((await startThread("01a14ecf-281e-7436-8c52-a524c5fabc99", { prompt: "x" })).status).toBe(404);
    expect((await startThread(project.id, { prompt: "   " })).status).toBe(400);
    const unmappedRes = await startThread(other.id, { prompt: "Check node" });
    expect(unmappedRes.status).toBe(400);
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_launch")).toBe(false);

    // Happy path: root workspace by default, model and options passed to T3
    mockState.launchThreadId = "thread-proj-1";
    const startRes = await startThread(project.id, {
      prompt: "Check the node version\nand pnpm too",
      modelSelection: {
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "high" }],
      },
    });
    expect(startRes.status).toBe(201);
    const thread = await startRes.json<ProjectT3Thread>();
    expect(thread).toMatchObject({
      projectId: project.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-proj-1",
      title: "Check the node version",
      state: "working",
      workspaceStrategy: "root",
      model: "claude-opus-4-7",
      providerInstanceId: "prov-claude",
      modelOptions: [{ id: "effort", value: "high" }],
    });
    const lastToolArgs = (name: string): Record<string, unknown> => {
      const found = mockState.toolCalls.filter((c) => c.name === name).at(-1);
      if (!found) throw new Error(`expected tool call ${name}`);
      return found.arguments;
    };

    const launchArgs = lastToolArgs("t3_thread_launch");
    expect(launchArgs).toMatchObject({
      projectId: "t3-proj-bitig",
      title: "Check the node version",
      clientRequestId: thread.id,
      modelSelection: {
        instanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "high" }],
      },
    });
    expect(launchArgs.workspaceStrategy).toBeUndefined();
    expect(String(launchArgs.message)).toContain("There is no Bitig task");
    expect(String(launchArgs.message)).toContain("Check the node version\nand pnpm too");

    // Worktree is still selectable
    mockState.launchThreadId = "thread-proj-2";
    const worktreeRes = await startThread(project.id, { prompt: "Try a branch", workspaceStrategy: "worktree" });
    expect(worktreeRes.status).toBe(201);
    expect((await worktreeRes.json<ProjectT3Thread>()).workspaceStrategy).toBe("worktree");

    // Listing reconciles state with t3_thread_list, newest first
    mockState.threadList = [
      {
        threadId: "thread-proj-1",
        projectId: "t3-proj-bitig",
        status: "waiting",
        pendingRequestCount: 1,
        settled: false,
      },
      { threadId: "thread-proj-2", projectId: "t3-proj-bitig", status: "completed", settled: true },
    ];
    const listRes = await request(`/api/t3/projects/${project.id}/threads`);
    expect(listRes.status).toBe(200);
    const listed = await listRes.json<ProjectT3ThreadsResponse>();
    expect(listed.threads.map((t) => [t.threadId, t.state])).toEqual([
      ["thread-proj-2", "finished"],
      ["thread-proj-1", "waiting_for_approval"],
    ]);
    expect(
      (await (await request(`/api/t3/projects/${other.id}/threads`)).json<ProjectT3ThreadsResponse>()).threads,
    ).toEqual([]);

    // Project threads show up as active sessions with their stored title
    const runs = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(runs.activeSessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ threadId: "thread-proj-1", projectId: project.id, title: "Check the node version" }),
      ]),
    );

    // Messages only reach threads recorded for that project
    expect((await sendMessage(project.id, "thread-unknown", { body: "hi" })).status).toBe(404);
    expect((await sendMessage(other.id, "thread-proj-1", { body: "hi" })).status).toBe(404);
    expect((await sendMessage(project.id, "thread-proj-1", { body: "" })).status).toBe(400);
    expect(mockState.toolCalls.some((c) => c.name === "t3_thread_send")).toBe(false);

    // A plain follow-up goes to the thread as-is
    const followRes = await sendMessage(project.id, "thread-proj-1", { body: "  Now check wrangler  " });
    expect(followRes.status).toBe(201);
    expect((await followRes.json<ProjectT3Thread>()).state).toBe("working");
    expect(lastToolArgs("t3_thread_send")).toMatchObject({ threadId: "thread-proj-1", message: "Now check wrangler" });

    // A model switch is refused mid-turn and nothing is sent
    const codexSelection = { providerInstanceId: "prov-codex", model: "gpt-6-sol" };
    mockState.threadStatus = "running";
    mockState.activeRunId = "run-1";
    mockState.threadList = mockState.threadList.map((t) =>
      t.threadId === "thread-proj-1" ? { ...t, status: "running", activeRunId: "run-1", pendingRequestCount: 0 } : t,
    );
    const sendsBefore = mockState.toolCalls.filter((c) => c.name === "t3_thread_send").length;
    const busyRes = await sendMessage(project.id, "thread-proj-1", { body: "switch", modelSelection: codexSelection });
    expect(busyRes.status).toBe(409);
    expect(await busyRes.json()).toMatchObject({ error: "thread_busy", state: "working" });
    expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send")).toHaveLength(sendsBefore);

    // Once the turn ends, the model switches and the follow-up carries the notice
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadList = mockState.threadList.map((t) =>
      t.threadId === "thread-proj-1" ? { ...t, status: "completed", activeRunId: null } : t,
    );
    const switchRes = await sendMessage(project.id, "thread-proj-1", {
      body: "switch",
      modelSelection: codexSelection,
    });
    expect(switchRes.status).toBe(201);
    expect(await switchRes.json<ProjectT3Thread>()).toMatchObject({
      model: "gpt-6-sol",
      providerInstanceId: "prov-codex",
      state: "working",
    });
    expect(lastToolArgs("t3_thread_configure")).toMatchObject({
      threadId: "thread-proj-1",
      modelSelection: { instanceId: "prov-codex", model: "gpt-6-sol" },
    });
    const switchSendArgs = lastToolArgs("t3_thread_send");
    expect(String(switchSendArgs.message)).toMatch(/^The thread switched to gpt-6-sol \(prov-codex\)\./);
    expect(String(switchSendArgs.message)).not.toContain("resume_from_checkpoint");

    // Archived projects cannot start new threads
    await request(`/api/projects/${project.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived: true }),
    });
    expect((await startThread(project.id, { prompt: "Check node" })).status).toBe(400);

    // When T3 is unreachable, active threads are listed as offline
    mockState.failMcpConnection = true;
    const offline = await (await request(`/api/t3/projects/${project.id}/threads`)).json<ProjectT3ThreadsResponse>();
    expect(offline.threads.find((t) => t.threadId === "thread-proj-1")?.state).toBe("offline");
    expect(offline.threads.find((t) => t.threadId === "thread-proj-2")?.state).toBe("finished");
  });

  it("starts planning threads in root without a worktree, passes interactionMode plan, and preserves work mode defaults (BIT-270)", async () => {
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

    const startThread = (body: Record<string, unknown>) =>
      request(`/api/t3/projects/${project.id}/threads`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

    // Rejects unknown mode
    expect((await startThread({ prompt: "Hi", mode: "unknown" })).status).toBe(400);

    // Planning mode forces workspaceStrategy: "root" even when "worktree" is passed,
    // sends interactionMode: "plan" to T3, and prepends the planning-partner header
    mockState.launchThreadId = "thread-plan-1";
    const planRes = await startThread({
      prompt: "What tasks are open and blocked?",
      mode: "planning",
      workspaceStrategy: "worktree",
      modelSelection: { providerInstanceId: "prov-claude", model: "claude-opus-4-7" },
    });
    expect(planRes.status).toBe(201);
    const planThread = await planRes.json<ProjectT3Thread>();
    expect(planThread).toMatchObject({
      projectId: project.id,
      threadId: "thread-plan-1",
      title: "What tasks are open and blocked?",
      mode: "planning",
      workspaceStrategy: "root",
      state: "working",
      model: "claude-opus-4-7",
      providerInstanceId: "prov-claude",
    });

    const planLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(planLaunchCall?.arguments).toMatchObject({
      projectId: "t3-proj-bitig",
      title: "What tasks are open and blocked?",
      clientRequestId: planThread.id,
      interactionMode: "plan",
      modelSelection: { instanceId: "prov-claude", model: "claude-opus-4-7" },
    });
    expect(planLaunchCall?.arguments.workspaceStrategy).toBeUndefined();
    const planPrompt = String(planLaunchCall?.arguments.message);
    expect(planPrompt).toContain('Planning conversation for Bitig project "Bitig" (BIT).');
    expect(planPrompt).toContain("never edit files or run destructive commands");
    expect(planPrompt).toContain("never call a task-writing tool");
    expect(planPrompt).not.toContain("add_task");
    expect(planPrompt).toContain("What tasks are open and blocked?");

    // Existing work threads still default to mode: "work", omit interactionMode, and honor worktree
    mockState.launchThreadId = "thread-work-1";
    const workRes = await startThread({
      prompt: "Spike a quick branch check",
      workspaceStrategy: "worktree",
    });
    expect(workRes.status).toBe(201);
    const workThread = await workRes.json<ProjectT3Thread>();
    expect(workThread).toMatchObject({
      threadId: "thread-work-1",
      mode: "work",
      workspaceStrategy: "worktree",
    });
    const workLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(workLaunchCall?.arguments.interactionMode).toBeUndefined();
    expect(workLaunchCall?.arguments.workspaceStrategy).toEqual({ type: "worktree", baseRef: "HEAD" });
    expect(String(workLaunchCall?.arguments.message)).toContain("There is no Bitig task");

    // Listing returns stored mode for both threads
    mockState.threadList = [
      { threadId: "thread-plan-1", projectId: "t3-proj-bitig", status: "completed", settled: true },
      { threadId: "thread-work-1", projectId: "t3-proj-bitig", status: "completed", settled: true },
    ];
    const listed = await (await request(`/api/t3/projects/${project.id}/threads`)).json<ProjectT3ThreadsResponse>();
    expect(listed.threads.map((t) => [t.threadId, t.mode, t.workspaceStrategy])).toEqual([
      ["thread-work-1", "work", "worktree"],
      ["thread-plan-1", "planning", "root"],
    ]);
  });
});
