import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { AgentRun, Project, T3TaskRunLiveResponse, Task } from "@bitig/core";
import { D1ProviderFailoverStore, T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { createFailoverTables, dropFailoverTables } from "./helpers/failover-tables";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: provider failover at launch", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
  });

  it("skips a provider at its limit at launch and refuses when every provider at the level is limited (#BIT-295)", async () => {
    await env.DB.batch(createFailoverTables.map((sql) => env.DB.prepare(sql)));
    try {
      await connectT3Host();
      const [connection] = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listConnections();
      if (!connection) throw new Error("T3 host was not connected");
      const failover = new D1ProviderFailoverStore(env.DB, connection.orgId);
      const now = Date.now();
      const limitUntil = now + 60 * 60 * 1000;
      for (const [providerInstanceId, model] of [
        ["prov-claude", "claude-opus-4-7"],
        ["prov-codex", "gpt-codex-max"],
      ] as const) {
        await failover.setModelLevel({
          hostId: connection.id,
          providerInstanceId,
          model,
          levelKey: "strong",
          rank: 0,
          status: "confirmed",
          source: "manual",
          now,
        });
      }
      await failover.recordProviderHealth({
        hostId: connection.id,
        providerInstanceId: "prov-claude",
        status: "limited",
        untilSource: "parsed",
        until: limitUntil,
        now,
      });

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
      const createTask = async (title: string): Promise<Task> =>
        (
          await request("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ projectId: project.id, title }),
          })
        ).json<Task>();
      const launchOnClaude = (taskId: string): Promise<Response> =>
        request(`/api/tasks/${taskId}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            workspaceStrategy: "worktree",
            providerInstanceId: "prov-claude",
            model: "claude-opus-4-7",
          }),
        });

      const substituted = await createTask("Runs on the next provider");
      const launchRes = await launchOnClaude(substituted.id);
      expect(launchRes.status).toBe(201);
      const launched = await launchRes.json<{ run: AgentRun }>();
      expect(launched.run.providerInstanceId).toBe("prov-codex");
      expect(launched.run.model).toBe("gpt-codex-max");
      expect(mockState.toolCalls.find((call) => call.name === "t3_thread_launch")?.arguments).toMatchObject({
        modelSelection: { instanceId: "prov-codex", model: "gpt-codex-max" },
      });

      await failover.recordProviderHealth({
        hostId: connection.id,
        providerInstanceId: "prov-codex",
        status: "degraded",
        untilSource: "default",
        until: limitUntil,
        now,
      });
      const refused = await createTask("Waits for a reset");
      const launchCount = mockState.toolCalls.filter((call) => call.name === "t3_thread_launch").length;
      const refusedRes = await launchOnClaude(refused.id);
      expect(refusedRes.status).toBe(400);
      expect(await refusedRes.text()).toContain("No provider has a confirmed model available");
      expect(mockState.toolCalls.filter((call) => call.name === "t3_thread_launch")).toHaveLength(launchCount);
      const refusedTask = await (await request(`/api/tasks/${refused.id}`)).json<Task>();
      expect(refusedTask.status).toBe("todo");
    } finally {
      await env.DB.batch(dropFailoverTables.map((sql) => env.DB.prepare(sql)));
    }
  });

  it("continues a run that stops on a usage limit on the next provider in place, without offering a stronger level (#BIT-297)", async () => {
    await env.DB.batch(createFailoverTables.map((sql) => env.DB.prepare(sql)));
    try {
      await connectT3Host();
      const [connection] = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listConnections();
      if (!connection) throw new Error("T3 host was not connected");
      const failover = new D1ProviderFailoverStore(env.DB, connection.orgId);
      for (const [providerInstanceId, model] of [
        ["prov-claude", "claude-opus-4-7"],
        ["prov-codex", "gpt-codex-max"],
      ] as const) {
        await failover.setModelLevel({
          hostId: connection.id,
          providerInstanceId,
          model,
          levelKey: "strong",
          rank: 0,
          status: "confirmed",
          source: "manual",
          now: Date.now(),
        });
      }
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
          body: JSON.stringify({ projectId: project.id, title: "Keeps going on another provider" }),
        })
      ).json<Task>();
      mockState.launchThreadId = "thread-usage-limit";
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

      mockState.threadStatus = "failed";
      mockState.activeRunId = null;
      mockState.recentRunStatus = "failed";
      mockState.threadItems = [
        { position: 0, type: "user_message", text: "Implement it" },
        { position: 1, type: "error", title: "Usage limit reached", text: "Claude usage limit reached. Resets in 2h." },
      ];
      const liveRes = await request(`/api/tasks/${task.id}/t3-run`);
      expect(liveRes.status).toBe(200);
      const live = await liveRes.json<T3TaskRunLiveResponse>();
      expect(live.run).toMatchObject({
        state: "working",
        threadId: "thread-usage-limit",
        providerInstanceId: "prov-codex",
        model: "gpt-codex-max",
        failoverAttempt: 1,
      });
      expect(live.nextLevelUp).toBeUndefined();
      expect(await failover.listActiveProviderHealth(connection.id, Date.now())).toEqual([
        expect.objectContaining({ providerInstanceId: "prov-claude", status: "limited", untilSource: "parsed" }),
      ]);
      const switches = (): number =>
        mockState.toolCalls.filter((call) => call.name === "t3_thread_configure" && call.arguments.modelSelection)
          .length;
      expect(mockState.toolCalls.findLast((call) => call.name === "t3_thread_configure")?.arguments).toMatchObject({
        threadId: "thread-usage-limit",
        modelSelection: { instanceId: "prov-codex", model: "gpt-codex-max" },
      });
      expect(
        String(mockState.toolCalls.findLast((call) => call.name === "t3_thread_send")?.arguments.message),
      ).toContain("Run `git status` first");
      const comments = await (await request(`/api/tasks/${task.id}/comments`)).json<{ body: string }[]>();
      expect(comments.map((comment) => comment.body)).toContain(
        "claude-opus-4-7 (prov-claude) hit its usage limit. Continued in place on gpt-codex-max (prov-codex) at level strong.",
      );

      // The thread runs on the new provider; later polls neither switch again nor switch back.
      mockState.threadStatus = "running";
      mockState.activeRunId = "run-after-failover";
      mockState.recentRunStatus = "running";
      const switchCount = switches();
      const again = await (await request(`/api/tasks/${task.id}/t3-run`)).json<T3TaskRunLiveResponse>();
      expect(again.run).toMatchObject({ state: "working", providerInstanceId: "prov-codex" });
      expect(switches()).toBe(switchCount);
    } finally {
      await env.DB.batch(dropFailoverTables.map((sql) => env.DB.prepare(sql)));
    }
  });
});
