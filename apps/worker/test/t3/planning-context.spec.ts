import { PROJECT_T3_CONTEXT_MAX_CHARS, extractProjectT3PlanningContext, stripProjectT3PromptHeader } from "@bitig/core";
import type {
  Project,
  ProjectT3Thread,
  ProjectT3ThreadMessagesResponse,
  ProjectT3ThreadsResponse,
  T3HostConnectionStatus,
  Task,
} from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: planning context and idea intake", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("injects bounded project context into new planning conversations and omits it from work threads (BIT-271)", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Bitig",
          key: "BIT",
          description: "Subscriptions-first AI planning & task system",
          resources: [
            { type: "repository", label: "GitHub", url: "https://github.com/workouse/bitig" },
            { type: "other", label: "Production", url: "https://bitig.workouse.com" },
            { type: "design", label: "Figma", url: "https://figma.com/file/bitig" },
          ],
        }),
      })
    ).json<Project>();

    await request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-ctx", t3ProjectTitle: "Bitig Workspace" }),
    });

    const createTask = async (body: Record<string, unknown>): Promise<Task> =>
      (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, ...body }),
        })
      ).json<Task>();

    const inProgress = await createTask({
      title: "Implement planning mode",
      status: "in_progress",
    });
    await request(`/api/tasks/${inProgress.id}/checkpoints/1`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        status: "IN_PROGRESS",
        stateSnapshot: {
          summary: "Added mode column",
          modifiedArtifacts: ["packages/core/src/domain/t3.ts"],
          decisionsMade: ["Always run planning threads in root without a worktree."],
          nextStepInstructions: "Wire routes",
        },
      }),
    });

    const readyTodo = await createTask({
      title: "Add keyboard shortcuts",
      status: "todo",
    });
    await request(`/api/tasks/${readyTodo.id}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        author: "Emre",
        authorType: "human",
        body: "Match Cmd+Enter across composers.",
      }),
    });

    await createTask({
      title: "Build Conversations screen",
      status: "todo",
      dependsOn: [inProgress.id],
    });
    await createTask({
      title: "Configure OAuth app",
      status: "todo",
      needsHuman: "Approve callback URL in Cloudflare Access",
    });
    await createTask({
      title: "Draft: Distill conversation summary",
      status: "todo",
      pendingApproval: true,
    });

    mockState.launchThreadId = "thread-plan-ctx";
    const planRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "What is open in this project and what is blocked?",
        mode: "planning",
      }),
    });
    expect(planRes.status).toBe(201);

    const planLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    const launchedMessage = String(planLaunchCall?.arguments.message);
    const injectedContext = extractProjectT3PlanningContext(launchedMessage);
    if (injectedContext === undefined) {
      throw new Error("Expected injected planning context");
    }
    expect(injectedContext.length).toBeLessThanOrEqual(PROJECT_T3_CONTEXT_MAX_CHARS);
    expect(injectedContext).toContain('## Project context: "Bitig" (key: BIT)');
    expect(injectedContext).toContain("Subscriptions-first AI planning & task system");
    expect(injectedContext).toContain("- [repository] GitHub: https://github.com/workouse/bitig");
    expect(injectedContext).toContain("- [other] Production: https://bitig.workouse.com");
    expect(injectedContext).toContain("- [design] Figma: https://figma.com/file/bitig");
    expect(injectedContext).toContain(
      "### Open tasks (5 total — 1 in progress, 1 todo, 2 blocked, 1 pending approval)",
    );
    expect(injectedContext).toContain("BIT-1: Implement planning mode");
    expect(injectedContext).toContain("BIT-2: Add keyboard shortcuts");
    expect(injectedContext).toContain("BIT-3: Build Conversations screen (blocked by BIT-1)");
    expect(injectedContext).toContain(
      "BIT-4: Configure OAuth app (needs human: Approve callback URL in Cloudflare Access)",
    );
    expect(injectedContext).toContain("BIT-5: Draft: Distill conversation summary");
    expect(injectedContext).toContain("BIT-1 (decision): Always run planning threads in root without a worktree.");
    expect(injectedContext).toContain("BIT-2 (comment by Emre): Match Cmd+Enter across composers.");
    expect(injectedContext).toContain("list_tasks");
    expect(injectedContext).toContain("get_task");
    const conversation = await planRes.json<{ id: string }>();
    expect(launchedMessage).toContain(`conversation id is ${conversation.id}.`);
    expect(stripProjectT3PromptHeader(launchedMessage)).toBe("What is open in this project and what is blocked?");

    // Work threads do not inject <bitig-project-context>
    mockState.launchThreadId = "thread-work-no-ctx";
    const workRes = await request(`/api/t3/projects/${project.id}/threads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Run typecheck", mode: "work" }),
    });
    expect(workRes.status).toBe(201);
    const workLaunchCall = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(String(workLaunchCall?.arguments.message)).not.toContain("<bitig-project-context>");
    expect(extractProjectT3PlanningContext(String(workLaunchCall?.arguments.message))).toBeUndefined();
  });

  it("takes an idea from a conversation without a project to a new project with draft tasks (BIT-277)", async () => {
    await connectT3Host();
    const json = { "Content-Type": "application/json" };
    const [host] = (await (await request("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>()).hosts;
    if (!host) throw new Error("Expected a connected host");

    // Without an ideas workspace the conversation cannot start
    const startIdea = (prompt: string) =>
      request("/api/t3/threads", { method: "POST", headers: json, body: JSON.stringify({ prompt }) });
    expect((await startIdea("A habit tracker")).status).toBe(400);

    expect(
      (
        await request("/api/t3/ideas-workspace", {
          method: "PUT",
          headers: json,
          body: JSON.stringify({ hostId: host.id, t3ProjectId: "t3-ideas", t3ProjectTitle: "bitig-ideas" }),
        })
      ).status,
    ).toBe(200);

    mockState.launchThreadId = "thread-idea-1";
    const startRes = await startIdea("A habit tracker");
    expect(startRes.status).toBe(201);
    const idea = await startRes.json<ProjectT3Thread>();
    expect(idea).toMatchObject({
      threadId: "thread-idea-1",
      mode: "planning",
      workspaceStrategy: "root",
      state: "working",
    });
    expect(idea.projectId).toBeUndefined();
    const launch = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch").at(-1);
    expect(launch?.arguments).toMatchObject({
      projectId: "t3-ideas",
      interactionMode: "plan",
      clientRequestId: idea.id,
    });
    expect(stripProjectT3PromptHeader(String(launch?.arguments.message))).toBe("A habit tracker");

    const listed = await (
      await request("/api/t3/threads")
    ).json<{ threads: ProjectT3Thread[]; projectIds: string[] }>();
    expect(listed.threads.map((thread) => thread.id)).toEqual([idea.id]);

    // The agent's reply to the draft request becomes a proposal on the conversation
    const draftRes = await request("/api/t3/threads/thread-idea-1/project-draft", { method: "POST" });
    expect(draftRes.status).toBe(200);
    const requestedAt = (await draftRes.json<ProjectT3Thread>()).proposalRequestedAt;
    if (!requestedAt) throw new Error("Expected a pending draft request");
    const proposal = {
      name: "Habit Tracker",
      key: "HAB",
      kind: "personal",
      description: "Track daily habits.",
      tasks: [
        { title: "Sketch the data model", description: "Habits and check-ins.", priority: "high" },
        { title: "Build the daily view", description: "" },
      ],
    };
    mockState.threadStatus = "completed";
    mockState.activeRunId = null;
    mockState.recentRunStatus = "completed";
    mockState.threadItems = [
      {
        position: 0,
        type: "assistant_message",
        text: `Here you go.\n\n\`\`\`json\n${JSON.stringify({ requestedAt, ...proposal })}\n\`\`\``,
        status: "completed",
      },
    ];
    const read = await (
      await request("/api/t3/threads/thread-idea-1/messages")
    ).json<ProjectT3ThreadMessagesResponse>();
    expect(read.thread.projectProposal).toEqual(proposal);
    expect(read.thread.proposalRequestedAt).toBeUndefined();

    // Confirming creates the project, its pending-approval tasks, and moves the conversation
    const createRes = await request("/api/t3/threads/thread-idea-1/project", {
      method: "POST",
      headers: json,
      body: JSON.stringify(proposal),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json<{ project: Project; thread: ProjectT3Thread }>();
    expect(created.project).toMatchObject({ name: "Habit Tracker", key: "HAB" });
    expect(created.thread).toMatchObject({ id: idea.id, projectId: created.project.id });
    expect(created.thread.projectProposal).toBeUndefined();

    const tasks = await (await request(`/api/tasks?projectId=${created.project.id}`)).json<Task[]>();
    expect(tasks.map((task) => task.title)).toEqual(["Sketch the data model", "Build the daily view"]);
    expect(tasks.every((task) => task.pendingApproval === true && task.sourceThreadId === idea.id)).toBe(true);

    const afterGlobal = await (
      await request("/api/t3/threads")
    ).json<{ threads: ProjectT3Thread[]; projectIds: string[] }>();
    expect(afterGlobal.threads).toEqual([]);
    expect(afterGlobal.projectIds).toEqual([created.project.id]);
    const inProject = await (
      await request(`/api/t3/projects/${created.project.id}/threads`)
    ).json<ProjectT3ThreadsResponse>();
    expect(inProject.threads.map((thread) => thread.id)).toEqual([idea.id]);

    // The conversation is claimed once: a second confirmation leaves no extra project behind
    const again = await request("/api/t3/threads/thread-idea-1/project", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ ...proposal, name: "Second try", key: "SEC" }),
    });
    expect(again.status).toBe(404);
    const projects = await (await request("/api/projects")).json<Project[]>();
    expect(projects.map((project) => project.key)).toEqual(["HAB"]);
  });
});
