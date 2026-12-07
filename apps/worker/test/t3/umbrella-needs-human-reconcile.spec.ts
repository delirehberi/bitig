import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { T3HostConnectionStatus, T3RunsLiveResponse, Task } from "@bitig/core";
import { D1Storage } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config";
import type { AppEnv } from "../../src/index";
import { mcpRouter } from "../../src/routes/mcp";
import { BASE_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import { createMockT3Fetch } from "./helpers/mock-server";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: nested umbrella reconciliation and stale hosts", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];
  let createMappedBitigProject: T3TestContext["createMappedBitigProject"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host, createMappedBitigProject } = await createT3TestContext());
  });

  it("reconciles nested umbrella needsHuman when child needsHuman is cleared via REST or MCP and ignores no-op clears (#BIT-337)", async () => {
    const project = await createMappedBitigProject();

    const grandparent = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          title: "Grandparent umbrella",
          status: "in_progress",
          needsHuman: "Waiting on nested subtree",
        }),
      })
    ).json<Task>();
    const parent = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: grandparent.id,
          title: "Parent umbrella",
          status: "in_progress",
          needsHuman: "Waiting on child tasks",
        }),
      })
    ).json<Task>();
    const unrelatedChild = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: parent.id,
          title: "Unblocked child",
          status: "in_progress",
        }),
      })
    ).json<Task>();

    // Editing a child that does NOT have needsHuman (sending needsHuman: null as the task form does)
    // must NOT clear parent or grandparent needsHuman.
    const noopPatch = await request(`/api/tasks/${unrelatedChild.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Unblocked child edited", needsHuman: null }),
    });
    expect(noopPatch.status).toBe(200);
    expect((await (await request(`/api/tasks/${parent.id}`)).json<Task>()).needsHuman).toBe("Waiting on child tasks");
    expect((await (await request(`/api/tasks/${grandparent.id}`)).json<Task>()).needsHuman).toBe(
      "Waiting on nested subtree",
    );

    // Add two blocked children under parent.
    const childA = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: parent.id,
          title: "Blocked child A",
          status: "in_progress",
          needsHuman: "Need answer A",
        }),
      })
    ).json<Task>();
    const childB = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: parent.id,
          title: "Blocked child B",
          status: "in_progress",
          needsHuman: "Need answer B",
        }),
      })
    ).json<Task>();

    // Clearing childA via REST keeps parent and grandparent blocked because childB still needs human.
    expect(
      (
        await request(`/api/tasks/${childA.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ needsHuman: null }),
        })
      ).status,
    ).toBe(200);
    expect((await (await request(`/api/tasks/${childA.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await (await request(`/api/tasks/${parent.id}`)).json<Task>()).needsHuman).toBe("Waiting on child tasks");
    expect((await (await request(`/api/tasks/${grandparent.id}`)).json<Task>()).needsHuman).toBe(
      "Waiting on nested subtree",
    );

    // Clearing the last blocked child (childB) via MCP update_task clears both parent and grandparent.
    const mcpApp = new Hono<AppEnv>();
    const config = parseConfig(env);
    mcpApp.use("*", async (c, next) => {
      c.set("config", config);
      c.set("orgId", DEFAULT_ORGANISATION_ID);
      c.set("orgRole", "owner");
      c.set("storage", new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID }));
      c.set("t3Fetch", createMockT3Fetch(mockState));
      await next();
    });
    mcpApp.route("/mcp", mcpRouter);

    const mcpRes = await mcpApp.request(
      `${BASE_URL}/mcp`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "update_task", arguments: { id: childB.id, needsHuman: null } },
        }),
      },
      env,
    );
    expect(mcpRes.status).toBe(200);
    expect((await (await request(`/api/tasks/${childB.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await (await request(`/api/tasks/${parent.id}`)).json<Task>()).needsHuman).toBeUndefined();
    expect((await (await request(`/api/tasks/${grandparent.id}`)).json<Task>()).needsHuman).toBeUndefined();
  });

  it("keeps a failed host's sessions as stale and reports the host error (BIT-218)", async () => {
    await connectT3Host();
    const project = await createMappedBitigProject();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Host goes away" }),
      })
    ).json<Task>();
    await request(`/api/tasks/${task.id}/t3-run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerInstanceId: "prov-claude", model: "claude-opus-4-7" }),
    });
    mockState.threadList = [
      {
        threadId: "thread-abc-123",
        projectId: "t3-proj-bitig",
        title: "BIT-1 Host goes away",
        status: "running",
        activeRunId: "run-1",
        pendingRequestCount: 0,
        settled: false,
      },
    ];

    const healthy = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    expect(healthy.hostErrors).toEqual([]);
    expect(healthy.activeSessions).toEqual([
      expect.objectContaining({ threadId: "thread-abc-123", taskId: task.id, state: "working" }),
    ]);
    expect(healthy.activeSessions?.[0]?.stale).toBeUndefined();

    const { hosts } = await (await request("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostId = hosts[0]?.id;
    expect(hostId).toBeDefined();

    mockState.failMcpConnection = true;
    const failed = await (await request("/api/t3/runs")).json<T3RunsLiveResponse>();
    mockState.failMcpConnection = false;
    expect(failed.hostErrors).toEqual([expect.objectContaining({ hostId })]);
    expect(failed.hostErrors?.[0]?.message).toContain("unreachable");
    // The tracked run keeps its last known state and is marked stale rather than dropped
    expect(failed.runs).toEqual([expect.objectContaining({ taskId: task.id, state: "working" })]);
    expect(failed.activeSessions).toEqual([
      expect.objectContaining({ threadId: "thread-abc-123", taskId: task.id, state: "working", stale: true }),
    ]);
  });
});
