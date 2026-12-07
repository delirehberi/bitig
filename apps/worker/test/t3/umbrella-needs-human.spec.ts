import { DEFAULT_ORGANISATION_ID, defaultIdGenerator } from "@bitig/core";
import type { Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: umbrella needsHuman sync", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];
  let createMappedBitigProject: T3TestContext["createMappedBitigProject"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host, createMappedBitigProject } = await createT3TestContext());
  });

  it("marks an umbrella child as needs_human when T3 asks a pending question and restores it to running when answered in Bitig (#BIT-255)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella", status: "in_progress" }),
      })
    ).json<Task>();
    const childA = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Child A", parentId: umbrella.id, status: "in_progress" }),
      })
    ).json<Task>();
    const childB = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Child B", parentId: umbrella.id, status: "in_progress" }),
      })
    ).json<Task>();

    const [connection] = await store.listConnections();
    if (!connection) throw new Error("Expected connected T3 host");

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: umbrella.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-umb",
      state: "waiting_subagent",
      startedAt: now,
      updatedAt: now,
    });
    await store.setAgentRunWaitingFor(umbrella.id, { childTaskId: childA.id, now });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: childA.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-a",
      parentTaskId: umbrella.id,
      state: "working",
      startedAt: now,
      updatedAt: now,
    });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: childB.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-b",
      parentTaskId: umbrella.id,
      state: "working",
      startedAt: now,
      updatedAt: now,
    });
    await store.addAgentRunChild({ parentTaskId: umbrella.id, childTaskId: childA.id, startedAt: now });
    await store.addAgentRunChild({ parentTaskId: umbrella.id, childTaskId: childB.id, startedAt: now });

    // Child A asks an interactive question while Child B keeps working.
    mockState.pendingRequestIds = ["req-child-a"];
    mockState.pendingQuestions = [{ id: "q-a", header: "API", question: "Use v2 endpoint?" }];
    mockState.threadList = [
      {
        threadId: "thread-umb",
        projectId: "t3-proj-bitig",
        status: "idle",
        activeRunId: null,
        pendingRequestCount: 0,
        settled: false,
      },
      {
        threadId: "thread-child-a",
        projectId: "t3-proj-bitig",
        status: "waiting",
        activeRunId: null,
        pendingRequestCount: 1,
        settled: false,
      },
      {
        threadId: "thread-child-b",
        projectId: "t3-proj-bitig",
        status: "running",
        activeRunId: "run-b",
        pendingRequestCount: 0,
        settled: false,
      },
    ];

    await request("/api/t3/runs");

    const childAAfterSync = await (await request(`/api/tasks/${childA.id}`)).json<Task>();
    expect(childAAfterSync.needsHuman).toBe("API: Use v2 endpoint?");
    expect((await store.getAgentRunChild(umbrella.id, childA.id))?.state).toBe("needs_human");
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");

    // Answering Child A in Bitig clears needsHuman and restores Child A's umbrella row to running.
    const respondRes = await request(`/api/tasks/${childA.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "req-child-a", answers: { "q-a": "Yes" } }),
    });
    expect(respondRes.status).toBe(200);
    const childAAfterAnswer = await (await request(`/api/tasks/${childA.id}`)).json<Task>();
    expect(childAAfterAnswer.needsHuman).toBeUndefined();
    expect((await store.getAgentRunChild(umbrella.id, childA.id))?.state).toBe("running");
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("waiting_subagent");
  });

  it("clears umbrella needsHuman and restores finished umbrella run when child pending question is answered, while protecting umbrella's own waiting_for_approval (#BIT-337)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Umbrella waiting on child question",
          status: "in_progress",
          needsHuman: "Child A needs an answer",
        }),
      })
    ).json<Task>();
    const child = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Child A",
          parentId: umbrella.id,
          status: "in_progress",
          needsHuman: "API: Use v2 endpoint?",
        }),
      })
    ).json<Task>();

    const [connection] = await store.listConnections();
    if (!connection) throw new Error("Expected connected T3 host");

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: umbrella.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-umb-337",
      state: "finished",
      startedAt: now,
      updatedAt: now,
    });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: child.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-337",
      parentTaskId: umbrella.id,
      state: "waiting_for_approval",
      startedAt: now,
      updatedAt: now,
    });
    await store.addAgentRunChild({
      parentTaskId: umbrella.id,
      childTaskId: child.id,
      state: "needs_human",
      startedAt: now,
    });

    mockState.pendingRequestIds = ["req-child-337"];
    mockState.pendingQuestions = [{ id: "q-337", header: "API", question: "Use v2 endpoint?" }];

    const respondRes = await request(`/api/tasks/${child.id}/t3-run/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: "req-child-337", answers: { "q-337": "Yes" } }),
    });
    expect(respondRes.status).toBe(200);

    const umbrellaAfterAnswer = await (await request(`/api/tasks/${umbrella.id}`)).json<Task>();
    expect(umbrellaAfterAnswer.needsHuman).toBeUndefined();
    expect((await store.getAgentRunChild(umbrella.id, child.id))?.state).toBe("running");
    const umbrellaRunAfterAnswer = await store.getAgentRunByTaskId(umbrella.id);
    expect(umbrellaRunAfterAnswer?.state).toBe("waiting_subagent");
    expect(umbrellaRunAfterAnswer?.waitingForTaskId).toBe(child.id);

    // If the umbrella itself is waiting_for_approval (its own T3 interactive question),
    // clearing a child's needsHuman must NOT clear the umbrella's needsHuman.
    await request(`/api/tasks/${child.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: "Child follow-up" }),
    });
    await request(`/api/tasks/${umbrella.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: "Umbrella own T3 question" }),
    });
    await store.updateAgentRunState(umbrella.id, { state: "waiting_for_approval", now: Date.now() });
    await request(`/api/tasks/${child.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ needsHuman: null }),
    });
    const umbrellaStillWaiting = await (await request(`/api/tasks/${umbrella.id}`)).json<Task>();
    expect(umbrellaStillWaiting.needsHuman).toBe("Umbrella own T3 question");
  });

  it("clears umbrella needsHuman, transitions needs_human child row to done, and resumes umbrella when a needs_human child completes (#BIT-337)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const now = Date.now();

    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Umbrella blocked on child",
          status: "in_progress",
          needsHuman: "Waiting on child completion",
        }),
      })
    ).json<Task>();
    const child = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: umbrella.id,
          title: "Child blocked then completed",
          status: "in_progress",
          needsHuman: "Please clarify spec",
        }),
      })
    ).json<Task>();

    const [connection] = await store.listConnections();
    if (!connection) throw new Error("Expected connected T3 host");

    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: umbrella.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-umb-complete-337",
      state: "finished",
      startedAt: now,
      updatedAt: now,
    });
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: child.id,
      hostId: connection.id,
      t3ProjectId: "t3-proj-bitig",
      threadId: "thread-child-complete-337",
      parentTaskId: umbrella.id,
      state: "finished",
      startedAt: now,
      updatedAt: now,
    });
    await store.addAgentRunChild({
      parentTaskId: umbrella.id,
      childTaskId: child.id,
      state: "needs_human",
      startedAt: now,
    });

    const sendsBefore = mockState.toolCalls.filter((call) => call.name === "t3_thread_send").length;
    const completeRes = await request(`/api/tasks/${child.id}/complete`, { method: "POST" });
    expect(completeRes.status).toBe(200);

    expect((await (await request(`/api/tasks/${umbrella.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await store.getAgentRunChild(umbrella.id, child.id))?.state).toBe("done");
    expect((await store.getAgentRunByTaskId(umbrella.id))?.state).toBe("working");
    expect(mockState.toolCalls.filter((call) => call.name === "t3_thread_send").length).toBe(sendsBefore + 1);
  });
});
