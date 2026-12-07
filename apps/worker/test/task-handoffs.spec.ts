import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator } from "@bitig/core";
import { D1TaskHandoffStore } from "@bitig/storage-d1";
import { confirmTaskHandoff, submitTaskHandoff } from "../src/task-handoffs";
import { loadHandoffContext } from "../src/t3/handoff-context";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { HANDOFF_PACKET, REVIEWER, connectHandoffHost, handoffFixture } from "./helpers/handoff-fixture";

const options = () => ({ signal: new AbortController().signal });

describe("task role handoffs", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.prepare("DELETE FROM org_roles").run();
  });

  it("persists packet history and uncurated learnings through the role-authorized MCP tool", async () => {
    const fixture = await handoffFixture();
    expect(await fixture.callTool({ taskId: fixture.task.id, packet: HANDOFF_PACKET })).not.toContain('"isError":true');
    expect(
      await fixture.callTool({ taskId: fixture.task.id, packet: { ...HANDOFF_PACKET, summary: "Updated packet" } }),
    ).not.toContain('"isError":true');
    const history = await fixture.store.handoffs.list(fixture.task.id);
    expect(history).toHaveLength(2);
    expect(history[0]?.packet.summary).toBe("Updated packet");
    expect(history[1]?.packet.learnings).toEqual(HANDOFF_PACKET.learnings);
    const response = await fixture.request(`/api/tasks/${fixture.task.id}/handoffs`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ handoffs: history });
    expect(await new D1TaskHandoffStore(env.DB, defaultIdGenerator()).list(fixture.task.id)).toEqual([]);
  });

  it("rejects malformed packets, disallowed targets, mismatched run identity and role allowlist overrides", async () => {
    const fixture = await handoffFixture();
    expect(
      await fixture.callTool({ taskId: fixture.task.id, packet: { ...HANDOFF_PACKET, status: "complete" } }),
    ).toContain('"isError":true');
    expect(
      await fixture.callTool({
        taskId: fixture.task.id,
        packet: { ...HANDOFF_PACKET, suggested_next_role: "project-manager" },
      }),
    ).toContain("handoff_targets");
    const other = await handoffFixture();
    expect(await fixture.callTool({ taskId: other.task.id, packet: HANDOFF_PACKET })).toContain("another task");
    await fixture.request("/api/orgs/default/roles/junior-web-developer", {
      method: "PATCH",
      body: JSON.stringify({ toolAllowlist: ["get_task"] }),
    });
    expect(
      await fixture.callTool({ taskId: fixture.task.id, packet: HANDOFF_PACKET }, fixture.orgAuthorization),
    ).toContain("does not allow");
    expect(await fixture.store.handoffs.list(fixture.task.id)).toEqual([]);
  });

  it("only confirms the latest packet once, rejects agent confirmation and stale or changed roles", async () => {
    const fixture = await handoffFixture();
    const first = await submitTaskHandoff(fixture.deps, { taskId: fixture.task.id, packet: HANDOFF_PACKET }, options());
    const latest = await submitTaskHandoff(
      fixture.deps,
      { taskId: fixture.task.id, packet: HANDOFF_PACKET },
      options(),
    );
    const confirm = (handoffId: string, headers = {}) =>
      fixture.request(`/api/tasks/${fixture.task.id}/handoffs/confirm`, {
        method: "POST",
        headers,
        body: JSON.stringify({ handoffId, nextRole: "code-reviewer" }),
      });
    expect((await confirm(first.id)).status).toBe(409);
    expect((await confirm(latest.id, { "X-Bitig-Agent": "codex" })).status).toBe(403);
    expect((await confirm(latest.id)).status).toBe(200);
    expect((await fixture.storage.getTask(fixture.task.id))?.roleId).toBe(REVIEWER.id);
    expect((await confirm(latest.id)).status).toBe(409);
    expect((await fixture.store.handoffs.latest(fixture.task.id))?.confirmedBy).toBeTruthy();
    await expect(
      submitTaskHandoff(fixture.deps, { taskId: fixture.task.id, packet: HANDOFF_PACKET }, options()),
    ).rejects.toThrow("current active");
  });

  it("requires confirmation and a matching role before launch, including after manual role edits", async () => {
    const fixture = await handoffFixture();
    const handoff = await submitTaskHandoff(
      fixture.deps,
      { taskId: fixture.task.id, packet: HANDOFF_PACKET },
      options(),
    );
    await expect(loadHandoffContext(fixture.deps, fixture.task)).rejects.toThrow("confirm");
    await fixture.storage.updateTask(fixture.task.id, { roleId: REVIEWER.id });
    await expect(
      confirmTaskHandoff(
        fixture.deps,
        { taskId: fixture.task.id, handoffId: handoff.id, nextRole: "code-reviewer" },
        { ...options(), actor: "human" },
      ),
    ).rejects.toThrow("changed");
    expect((await fixture.store.handoffs.latest(fixture.task.id))?.confirmedAt).toBeNull();
  });

  it("runs developer → manual confirmation → reviewer with the latest checkpoint and no predecessor transcript", async () => {
    const fixture = await handoffFixture();
    await connectHandoffHost(fixture.store, fixture.task.projectId);
    await fixture.storage.addComment({ taskId: fixture.task.id, body: "PRIVATE_DEVELOPER_TRANSCRIPT" });
    await fixture.storage.saveCheckpoint({
      taskId: fixture.task.id,
      stepIndex: 4,
      status: "COMPLETED",
      stateSnapshot: {
        summary: "LATEST_DEVELOPER_CHECKPOINT",
        modifiedArtifacts: ["src/login.ts"],
        decisionsMade: [],
        nextStepInstructions: "Review login",
      },
    });
    await fixture.storage.saveCheckpoint({
      taskId: fixture.task.id,
      stepIndex: 1,
      status: "COMPLETED",
      stateSnapshot: {
        summary: "OLDER_CHECKPOINT",
        modifiedArtifacts: [],
        decisionsMade: [],
        nextStepInstructions: "Implement login",
      },
    });
    expect(await fixture.callTool({ taskId: fixture.task.id, packet: HANDOFF_PACKET })).not.toContain('"isError":true');
    const handoff = await fixture.store.handoffs.latest(fixture.task.id);
    if (!handoff) throw new Error("Missing handoff");
    const launch = () =>
      fixture.request(`/api/tasks/${fixture.task.id}/t3-run`, {
        method: "POST",
        body: JSON.stringify({ workspaceStrategy: "worktree", providerInstanceId: "codex", model: "gpt-test" }),
      });
    expect((await launch()).status).toBe(400);
    expect(fixture.host.launchedPrompts()).toEqual([]);
    expect(
      (
        await fixture.request(`/api/tasks/${fixture.task.id}/handoffs/confirm`, {
          method: "POST",
          body: JSON.stringify({ handoffId: handoff.id, nextRole: "code-reviewer" }),
        })
      ).status,
    ).toBe(200);
    const { id, taskId, t3ProjectId, threadId, roleId } = fixture.run;
    await fixture.store.saveAgentRun({
      id,
      taskId,
      t3ProjectId,
      threadId,
      roleId,
      state: "finished",
      startedAt: Date.parse(fixture.run.startedAt),
      updatedAt: Date.now(),
    });
    const launched = await launch();
    expect(launched.status, await launched.clone().text()).toBe(201);
    const prompt = fixture.host.launchedPrompts().at(-1);
    expect(prompt).toContain("## Role: Code Reviewer");
    expect(prompt).toContain(HANDOFF_PACKET.summary);
    expect(prompt).toContain("LATEST_DEVELOPER_CHECKPOINT");
    expect(prompt).not.toContain("OLDER_CHECKPOINT");
    expect(prompt).not.toContain("PRIVATE_DEVELOPER_TRANSCRIPT");
    expect((await fixture.store.getAgentRunByTaskId(fixture.task.id))?.roleId).toBe(REVIEWER.id);
  });
});
