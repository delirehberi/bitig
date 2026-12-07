import type { AgentRun, Project, T3TaskRunLiveResponse, Task } from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: offline queueing", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  describe("offline queueing and single-flight reconnect dispatch (#BIT-161)", () => {
    async function setupMappedProjectAndTask(title = "Offline queued task"): Promise<{ project: Project; task: Task }> {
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
      const task = await (
        await request("/api/tasks", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ projectId: project.id, title }),
        })
      ).json<Task>();
      return { project, task };
    }

    it("queues an approved launch and follow-up replies while the host is unreachable, then dispatches once in order on reconnect", async () => {
      await connectT3Host();
      const { task } = await setupMappedProjectAndTask("Queue launch & replies");

      // Host goes offline before launch
      mockState.failMcpConnection = true;

      const launchRes = await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceStrategy: "worktree",
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
        }),
      });
      expect(launchRes.status).toBe(201);
      const launched = await launchRes.json<{ run: AgentRun; task: Task }>();
      expect(launched.run.state).toBe("queued");
      expect(launched.run.threadId).toBe(`queued:${launched.run.id}`);
      expect(launched.task.status).toBe("in_progress");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);

      // Queue two follow-up replies while still offline
      const reply1Res = await request(`/api/tasks/${task.id}/t3-run/reply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "First queued follow-up", author: "emre" }),
      });
      expect(reply1Res.status).toBe(201);
      const reply1 = await reply1Res.json<{ comment: { id: string }; run: AgentRun }>();
      expect(reply1.run.state).toBe("queued");

      const comment2Res = await request(`/api/tasks/${task.id}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body: "Second queued comment", author: "emre" }),
      });
      expect(comment2Res.status).toBe(201);
      const comment2 = await comment2Res.json<{ id: string }>();

      // Live status while still offline keeps state = "queued"
      const stillOffline = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(stillOffline.run?.state).toBe("queued");

      // Host comes back online: concurrent dispatch + live status calls must launch at most once
      mockState.failMcpConnection = false;
      const [dispatchRes, liveRes] = await Promise.all([
        request(`/api/tasks/${task.id}/t3-run/dispatch`, { method: "POST" }),
        request(`/api/tasks/${task.id}/t3-run`),
      ]);
      expect(dispatchRes.status).toBe(200);
      expect(liveRes.status).toBe(200);
      const dispatched = await dispatchRes.json<T3TaskRunLiveResponse>();
      expect(dispatched.run?.state).toBe("working");
      expect(dispatched.run?.threadId).toBe("thread-abc-123");

      const launchCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch");
      expect(launchCalls).toHaveLength(1);
      expect(launchCalls[0]?.arguments).toMatchObject({
        projectId: "t3-proj-bitig",
        clientRequestId: "BIT-1",
      });

      const sendCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_send");
      expect(sendCalls).toHaveLength(2);
      expect(String(sendCalls[0]?.arguments.message)).toContain("First queued follow-up");
      expect(String(sendCalls[1]?.arguments.message)).toContain("Second queued comment");
      expect(String(sendCalls[0]?.arguments.clientRequestId)).toContain(reply1.comment.id);
      expect(String(sendCalls[1]?.arguments.clientRequestId)).toContain(comment2.id);

      // Calling dispatch again is a no-op and never re-launches
      const secondDispatch = await (
        await request(`/api/tasks/${task.id}/t3-run/dispatch`, { method: "POST" })
      ).json<T3TaskRunLiveResponse>();
      expect(secondDispatch.run?.state).toBe("working");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(1);
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_send")).toHaveLength(2);
    });

    it("queues a launch when the OAuth token is expired and dispatches automatically upon OAuth callback reconnect", async () => {
      await connectT3Host();
      await env.DB.prepare("UPDATE t3_connections SET expires_at = ?")
        .bind(Date.now() - 60_000)
        .run();
      const { task } = await setupMappedProjectAndTask("Expired token queue");

      const launchRes = await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      });
      expect(launchRes.status).toBe(201);
      const launched = await launchRes.json<{ run: AgentRun }>();
      expect(launched.run.state).toBe("queued");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);

      // Reconnect OAuth with a valid token: callback drains the queued launch immediately
      mockState.expiresInSeconds = 3600;
      await connectT3Host();

      const launchCalls = mockState.toolCalls.filter((c) => c.name === "t3_thread_launch");
      expect(launchCalls).toHaveLength(1);
      expect(launchCalls[0]?.arguments.clientRequestId).toBe("BIT-1");

      const live = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(live.run?.state).toBe("working");
      expect(live.run?.threadId).toBe("thread-abc-123");
    });

    it("cancels a queued run while offline and does not dispatch it when the host later reconnects", async () => {
      await connectT3Host();
      const { task } = await setupMappedProjectAndTask("Cancel while queued");
      mockState.failMcpConnection = true;

      const launchRes = await request(`/api/tasks/${task.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      });
      expect(launchRes.status).toBe(201);
      expect((await launchRes.json<{ run: AgentRun }>()).run.state).toBe("queued");

      const stopRes = await request(`/api/tasks/${task.id}/t3-run/stop`, { method: "POST" });
      expect(stopRes.status).toBe(200);
      const stopped = await stopRes.json<T3TaskRunLiveResponse>();
      expect(stopped.run?.state).toBe("stopped");

      // Reconnect host and check runs + live status: cancelled run must not launch
      mockState.failMcpConnection = false;
      await request("/api/t3/runs");
      const afterReconnect = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(afterReconnect.run?.state).toBe("stopped");
      expect(mockState.toolCalls.filter((c) => c.name === "t3_thread_launch")).toHaveLength(0);
    });
  });
});
