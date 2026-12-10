import {
  T3_PERMISSION_REQUIRED_MESSAGE,
  type Project,
  type ProjectT3ThreadMessagesResponse,
  type T3TaskRunLiveResponse,
  type Task,
} from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext, type T3TestContext } from "./helpers/context";

const QUESTION = { id: "scope", question: "Include migration?", options: [{ label: "Yes" }, { label: "No" }] };

describe("pending permissions and questions (#BIT-394)", () => {
  let context: T3TestContext;
  let project: Project;

  beforeEach(async () => {
    context = await createT3TestContext();
    await context.connectT3Host();
    project = await (await post("/api/projects", { name: "Bitig", key: "BIT" })).json<Project>();
    await context.request(`/api/t3/mappings/${project.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" }),
    });
  });

  function post(path: string, body: object) {
    return context.request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function startConversation() {
    context.mockState.launchThreadId = "thread-permission";
    const path = `/api/t3/projects/${project.id}/threads`;
    expect((await post(path, { prompt: "Check permissions" })).status).toBe(201);
    return `${path}/thread-permission`;
  }

  function clearRequest() {
    Object.assign(context.mockState, {
      pendingRequestCount: 0,
      pendingRequestIds: [],
      pendingQuestions: [],
      threadStatus: "completed",
      recentRunStatus: "completed",
      activeRunId: null,
    });
  }

  it.each(["permission", "question"])(
    "reconciles a conversation %s and clears it after an external answer",
    async (kind) => {
      const path = await startConversation();
      Object.assign(context.mockState, {
        pendingRequestCount: kind === "permission" ? 1 : 0,
        pendingRequestIds: kind === "question" ? ["req-scope"] : [],
        pendingQuestions: kind === "question" ? [QUESTION] : [],
      });
      const waiting = await (await context.request(`${path}/messages`)).json<ProjectT3ThreadMessagesResponse>();
      expect(waiting.thread.state).toBe("waiting_for_approval");
      expect(waiting.pendingQuestions).toEqual(kind === "question" ? [QUESTION] : []);
      expect(waiting.pendingRequestId).toBe(kind === "question" ? "req-scope" : undefined);
      clearRequest();
      const cleared = await (await context.request(`${path}/messages`)).json<ProjectT3ThreadMessagesResponse>();
      expect(cleared.thread.state).toBe("finished");
      expect(cleared.pendingRequestId).toBeUndefined();
      expect(cleared.pendingQuestions).toEqual([]);
    },
  );

  it.each(["permission", "question"])(
    "surfaces a task %s in needsHuman and clears it when T3 finishes",
    async (kind) => {
      const task = await (await post("/api/tasks", { projectId: project.id, title: "Permission task" })).json<Task>();
      const path = `/api/tasks/${task.id}/t3-run`;
      await post(path, {});
      Object.assign(context.mockState, {
        pendingRequestCount: 1,
        pendingRequestIds: kind === "question" ? ["req-scope"] : [],
        pendingQuestions: kind === "question" ? [QUESTION] : [],
      });
      const waiting = await (await context.request(path)).json<T3TaskRunLiveResponse>();
      expect(waiting.run?.state).toBe("waiting_for_approval");
      expect(waiting.task?.needsHuman).toBe(kind === "question" ? QUESTION.question : T3_PERMISSION_REQUIRED_MESSAGE);
      clearRequest();
      const cleared = await (await context.request(path)).json<T3TaskRunLiveResponse>();
      expect(cleared.run?.state).toBe("finished");
      const stored = await (await context.request(`/api/tasks/${task.id}`)).json<Task>();
      expect(stored.needsHuman).toBeUndefined();
    },
  );

  it.each(["list", "read"] as const)("keeps the task's question when T3 fails to %s the request", async (action) => {
    const task = await (await post("/api/tasks", { projectId: project.id, title: "Permission task" })).json<Task>();
    const path = `/api/tasks/${task.id}/t3-run`;
    await post(path, {});
    Object.assign(context.mockState, {
      pendingRequestCount: 1,
      pendingRequestIds: ["req-scope"],
      pendingQuestions: [QUESTION],
    });
    await context.request(path);
    context.mockState.failPendingRequestAction = action;
    const live = await (await context.request(path)).json<T3TaskRunLiveResponse>();
    expect(live.run?.state).toBe("waiting_for_approval");
    expect(live.pendingRequestUnreadable).toBe(true);
    await context.request("/api/t3/runs");
    const stored = await (await context.request(`/api/tasks/${task.id}`)).json<Task>();
    expect(stored.needsHuman).toBe(QUESTION.question);
    const milestones = await (
      await context.request(`/api/tasks/${task.id}/run-milestones`)
    ).json<{ detail: object }[]>();
    expect(milestones.filter(({ detail }) => "kind" in detail && detail.kind === "question")).toHaveLength(1);
  });

  it.each(["permission", "question"] as const)(
    "keeps automatic request updates authored by Bitig for a signed-in person (%s)",
    async (kind) => {
      const cookie = await context.signIn();
      const signedRequest = (path: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        headers.set("Cookie", cookie);
        headers.delete("Authorization");
        return context.request(path, { ...init, headers });
      };
      const signedPost = (path: string, body: object) =>
        signedRequest(path, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      const task = await (
        await signedPost("/api/tasks", { projectId: project.id, title: "Signed-in task" })
      ).json<Task>();
      const path = `/api/tasks/${task.id}/t3-run`;
      await signedPost(path, {});
      Object.assign(context.mockState, {
        pendingRequestCount: 1,
        pendingRequestIds: kind === "question" ? ["req-scope"] : [],
        pendingQuestions: kind === "question" ? [QUESTION] : [],
      });
      const waiting = await (await signedRequest(path)).json<T3TaskRunLiveResponse>();
      expect(waiting.task).toMatchObject({
        needsHuman: kind === "question" ? QUESTION.question : T3_PERMISSION_REQUIRED_MESSAGE,
        updatedBy: "bitig",
      });
      clearRequest();
      await signedRequest(path);
      const stored = await (await signedRequest(`/api/tasks/${task.id}`)).json<Task>();
      expect(stored.needsHuman).toBeUndefined();

      const spoofed = await (
        await signedPost(`/api/tasks/${task.id}/comments`, {
          body: "Browser comment",
          author: "bitig",
          authorType: "agent",
        })
      ).json<{ author: string; authorType: string }>();
      expect(spoofed).toMatchObject({ author: "Admin", authorType: "human" });
    },
  );

  it("reports a conversation request T3 could not read", async () => {
    const path = await startConversation();
    Object.assign(context.mockState, { pendingRequestCount: 1, failPendingRequestAction: "list" });
    const waiting = await (await context.request(`${path}/messages`)).json<ProjectT3ThreadMessagesResponse>();
    expect(waiting.thread.state).toBe("waiting_for_approval");
    expect(waiting.pendingRequestUnreadable).toBe(true);
  });

  it("answers only a pending question belonging to the recorded conversation", async () => {
    const path = await startConversation();
    context.mockState.pendingRequestIds = ["req-scope"];
    context.mockState.pendingQuestions = [QUESTION];
    const body = { requestId: "req-scope", answers: { scope: "Yes" } };
    expect((await post(`${path}/respond`, { ...body, requestId: "stale-request" })).status).toBe(400);
    expect((await post(`${path.replace("thread-permission", "unknown-thread")}/respond`, body)).status).toBe(404);
    expect((await post(`${path}/respond`, body)).status).toBe(200);
    expect(context.mockState.toolCalls).toContainEqual({
      name: "t3_pending_request",
      arguments: {
        action: "respond",
        threadId: "thread-permission",
        ...body,
      },
    });
  });

  it("never forwards an unreadable permission as a question answer", async () => {
    const path = await startConversation();
    context.mockState.pendingRequestCount = 1;
    context.mockState.pendingRequestIds = ["permission-request"];
    expect(
      (
        await post(`${path}/respond`, {
          requestId: "permission-request",
          answers: { permission: "Allow" },
        })
      ).status,
    ).toBe(400);
    expect(
      context.mockState.toolCalls.filter(
        (call) => call.name === "t3_pending_request" && call.arguments.action === "respond",
      ),
    ).toEqual([]);
  });
});
