import type { AgentRun, Project, T3HostConnectionStatus, Task, UmbrellaChildrenStatusResponse } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import type { MockT3ServerState } from "./helpers/mock-state";
import { HOST_A_MCP_URL, createMultiHostContext, createMultiHostRequests } from "./helpers/multi-host";

describe("hierarchy containment and legacy inventory (#BIT-151)", () => {
  let hostAState: MockT3ServerState;
  let multiApp: ReturnType<typeof createApp>;
  let testClientIp: string;

  const { multiRequest, authorizeHost, multiMcpCall } = createMultiHostRequests(
    () => multiApp,
    () => testClientIp,
  );

  beforeEach(async () => {
    ({ hostAState, multiApp, testClientIp } = await createMultiHostContext());
  });

  it("enforces explicit containment vs mentions/dependencies, excludes archived children from launches, and blocks active-delegation reparent/delete (#BIT-195)", async () => {
    hostAState.remoteProjects = [{ id: "t3-proj-exp", title: "ExplicitSpec", workspaceRoot: "~/www/explicit" }];
    await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
    const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
    const hostA = hosts[0];
    if (!hostA) throw new Error("Expected Host A");

    const proj = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Explicit Project",
          key: "EXP",
          hostId: hostA.id,
          workspaceRoot: "~/www/explicit",
        }),
      })
    ).json<Project>();

    const umbrella = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Umbrella parent",
          description: "References #EXP-3 and #EXP-4 as context",
        }),
      })
    ).json<Task>();

    const childExplicit = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Explicit child",
          parentId: umbrella.id,
        }),
      })
    ).json<Task>();

    // EXP-3: Mentioned only (no parentId)
    const mentionOnly = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: proj.id, title: "Mentioned only" }),
      })
    ).json<Task>();

    // EXP-4: Reverse dependsOn umbrella (no parentId)
    const depOnly = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Depends on umbrella only",
          dependsOn: [umbrella.id],
        }),
      })
    ).json<Task>();

    // EXP-5: Explicit child that also depends on unfinished umbrella -> blocked in explicit mode
    const explicitAlsoDep = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Explicit child blocked by umbrella dependency",
          parentId: umbrella.id,
          dependsOn: [umbrella.id],
        }),
      })
    ).json<Task>();

    // EXP-6: Explicit child archived -> preserved in containment but excluded from launches
    const archivedChild = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: proj.id,
          title: "Archived child",
          parentId: umbrella.id,
          status: "archived",
        }),
      })
    ).json<Task>();

    const childrenRes = await multiRequest(`/api/tasks/${umbrella.id}/children`);
    expect(childrenRes.status).toBe(200);
    const childrenBody = await childrenRes.json<UmbrellaChildrenStatusResponse>();
    expect(childrenBody.children.map((c) => c.taskId)).toEqual([
      childExplicit.id,
      explicitAlsoDep.id,
      archivedChild.id,
    ]);
    expect(childrenBody.children.some((c) => c.taskId === mentionOnly.id || c.taskId === depOnly.id)).toBe(false);
    expect(childrenBody.readyBatch.map((b) => b.taskId)).toEqual([childExplicit.id]);
    expect(childrenBody.children.find((c) => c.taskId === explicitAlsoDep.id)?.waitingReason).toMatchObject({
      reason: "blocked",
      blockingTaskId: umbrella.id,
    });

    // Start umbrella and report clean git metadata
    hostAState.launchThreadIds = ["thread-exp-umb"];
    const startUmb = await (
      await multiRequest(`/api/tasks/${umbrella.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      })
    ).json<{ run: AgentRun }>();
    await multiMcpCall("report_t3_git_metadata", {
      taskId: "EXP-1",
      runId: startUmb.run.id,
      threadId: "thread-exp-umb",
      metadata: {
        branch: "bitig/EXP-1",
        headSha: "1000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/exp-1",
        dirty: false,
      },
    });

    // Reject starting non-child, archived child, and umbrella-dependent child via start_t3_thread
    const launchNonChild = await multiMcpCall("start_t3_thread", {
      taskId: mentionOnly.id,
      parentTaskId: "EXP-1",
    });
    expect(launchNonChild.isError).toBe(true);
    expect(launchNonChild.text).toContain("must have parentId set to umbrella task EXP-1");

    const launchDepOnly = await multiMcpCall("start_t3_thread", {
      taskId: depOnly.id,
      parentTaskId: "EXP-1",
    });
    expect(launchDepOnly.isError).toBe(true);
    expect(launchDepOnly.text).toContain("must have parentId set to umbrella task EXP-1");

    const launchArchived = await multiMcpCall("start_t3_thread", {
      taskId: archivedChild.id,
      parentTaskId: "EXP-1",
    });
    expect(launchArchived.isError).toBe(true);
    expect(launchArchived.text).toMatch(/archived/i);

    const launchBlockedChild = await multiMcpCall("start_t3_thread", {
      taskId: explicitAlsoDep.id,
      parentTaskId: "EXP-1",
    });
    expect(launchBlockedChild.isError).toBe(true);
    expect(launchBlockedChild.text).toContain("EXP-1");

    // Start explicit child and verify active-delegation guards prevent reparenting or deleting
    hostAState.launchThreadIds = ["thread-exp-child"];
    const startChild = await multiMcpCall("start_t3_thread", {
      taskId: childExplicit.id,
      parentTaskId: "EXP-1",
    });
    expect(startChild.isError).toBeFalsy();

    const reparentWhileActive = await multiRequest(`/api/tasks/${childExplicit.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: null }),
    });
    expect(reparentWhileActive.status).toBe(400);

    const deleteChildWhileActive = await multiRequest(`/api/tasks/${childExplicit.id}`, {
      method: "DELETE",
    });
    expect(deleteChildWhileActive.status).toBe(400);

    const deleteUmbrellaWhileActive = await multiRequest(`/api/tasks/${umbrella.id}`, {
      method: "DELETE",
    });
    expect(deleteUmbrellaWhileActive.status).toBe(400);

    // Stop active child run -> now detaching & deleting succeed cleanly
    expect((await multiRequest(`/api/tasks/${childExplicit.id}/t3-run/stop`, { method: "POST" })).status).toBe(200);
    const detachAfterStop = await multiRequest(`/api/tasks/${childExplicit.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ parentId: null }),
    });
    expect(detachAfterStop.status).toBe(200);
    expect((await detachAfterStop.json<Task>()).parentId).toBeUndefined();
  });
});
