import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, ROLE_ROUTER_ACTOR, ROLE_TEMPLATE_SEEDS } from "@bitig/core";
import { mintMcpRunToken } from "../src/mcp-run-token";
import { TEST_T3_ENCRYPTION_KEY } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { HANDOFF_PACKET, connectHandoffHost, handoffFixture } from "./helpers/handoff-fixture";

function roleId(slug: string): string {
  const seed = ROLE_TEMPLATE_SEEDS.find((candidate) => candidate.slug === slug);
  if (!seed) throw new Error(`Missing role ${slug}`);
  return seed.id;
}

async function transitionFixture(startSlug: string, settings = { automatic: true, maxHops: 10 }) {
  const fixture = await handoffFixture();
  // The test host keeps one connection per URL, so an earlier fixture's connection is dropped first.
  await env.DB.prepare("DELETE FROM t3_connections").run();
  await connectHandoffHost(fixture.store, fixture.task.projectId);
  const { id, taskId, t3ProjectId, threadId, startedAt } = fixture.run;
  await fixture.storage.updateTask(taskId, { roleId: roleId(startSlug), status: "in_progress" });
  await fixture.store.saveAgentRun({
    id,
    taskId,
    t3ProjectId,
    threadId,
    state: "working",
    roleId: roleId(startSlug),
    startedAt: Date.parse(startedAt),
    updatedAt: Date.now(),
  });
  const saved = await fixture.request("/api/orgs/default/role-transitions", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
  expect(saved.status).toBe(200);

  const currentRun = async () => {
    const run = await fixture.store.getAgentRunByTaskId(taskId);
    if (!run) throw new Error("Missing run");
    return run;
  };
  /** Calls an MCP tool as the task's current run. */
  const callAsRun = async (name: string, args: Record<string, unknown>) => {
    const token = await mintMcpRunToken(
      { runId: (await currentRun()).id, orgId: DEFAULT_ORGANISATION_ID },
      TEST_T3_ENCRYPTION_KEY,
    );
    const response = await fixture.request("/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const text = await response.text();
    expect(text).not.toContain('"isError":true');
    return text;
  };
  const endTurn = async () => {
    fixture.host.finish();
    expect((await fixture.request(`/api/tasks/${taskId}/t3-run`)).status).toBe(200);
  };
  const handOff = async (suggested: string) => {
    await callAsRun("handoff_task", {
      taskId,
      packet: { ...HANDOFF_PACKET, learnings: [], suggested_next_role: suggested },
    });
    await endTurn();
  };
  const task = async () => {
    const found = await fixture.storage.getTask(taskId);
    if (!found) throw new Error("Missing task");
    return found;
  };
  return { ...fixture, handOff, callAsRun, currentRun, readTask: task };
}

describe("automatic role transitions (#BIT-238)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch(["DELETE FROM org_roles", "DELETE FROM org_role_transitions"].map((sql) => env.DB.prepare(sql)));
  });

  it("flows PM → developer → reviewer → devops, and the deploy waits for a person", async () => {
    const fixture = await transitionFixture("project-manager");
    for (const slug of ["junior-web-developer", "code-reviewer", "devops-engineer"]) {
      await fixture.handOff(slug);
      expect((await fixture.currentRun()).roleId).toBe(roleId(slug));
      expect((await fixture.currentRun()).state).toBe("working");
    }
    expect(fixture.host.launchedPrompts()).toHaveLength(3);
    expect(fixture.host.launchedPrompts().at(-1)).toContain("## Role: DevOps Engineer");
    expect(fixture.host.launchedPrompts().at(-1)).toContain("`deploy`");
    expect((await fixture.readTask()).needsHuman).toBeUndefined();

    await fixture.callAsRun("request_approval", {
      task: fixture.task.id,
      gate: "deploy",
      action: "wrangler deploy",
      reason: "Ship it",
    });
    expect((await fixture.readTask()).needsHuman).toContain("wrangler deploy");
    expect((await fixture.currentRun()).awaitingApproval?.gate).toBe("deploy");
  });

  it("leaves the deploy gate off for an autonomous role", async () => {
    const fixture = await transitionFixture("code-reviewer");
    await fixture.request("/api/orgs/default/roles/devops-engineer", {
      method: "PATCH",
      body: JSON.stringify({ autonomy: "autonomous" }),
    });
    await fixture.handOff("devops-engineer");
    expect(fixture.host.launchedPrompts().at(-1)).not.toContain("`deploy`");
  });

  it("replaces a disallowed suggestion with an allowed role and logs why", async () => {
    const fixture = await transitionFixture("junior-web-developer");
    await fixture.handOff("devops-engineer");
    expect((await fixture.currentRun()).roleId).toBe(roleId("code-reviewer"));
    const log = (await fixture.storage.getComments(fixture.task.id)).filter(
      (entry) => entry.author === ROLE_ROUTER_ACTOR,
    );
    expect(log[0]?.body).toContain("suggested `devops-engineer` is not an allowed target");
  });

  it("escalates a developer ↔ reviewer loop, and a person's confirmation clears it", async () => {
    const fixture = await transitionFixture("junior-web-developer");
    for (const slug of ["code-reviewer", "junior-web-developer", "code-reviewer"]) await fixture.handOff(slug);
    await fixture.handOff("junior-web-developer");
    expect(fixture.host.launchedPrompts()).toHaveLength(3);
    expect((await fixture.readTask()).roleId).toBe(roleId("code-reviewer"));
    expect((await fixture.readTask()).needsHuman).toContain("bouncing between two roles");

    const handoff = await fixture.store.handoffs.latest(fixture.task.id);
    const confirmed = await fixture.request(`/api/tasks/${fixture.task.id}/handoffs/confirm`, {
      method: "POST",
      body: JSON.stringify({ handoffId: handoff?.id, nextRole: "junior-web-developer" }),
    });
    expect(confirmed.status).toBe(200);
    expect((await fixture.readTask()).needsHuman).toBeUndefined();
    expect((await fixture.readTask()).roleId).toBe(roleId("junior-web-developer"));
  });

  it("stops at the hop limit and at a manual role without starting a run", async () => {
    const limited = await transitionFixture("project-manager", { automatic: true, maxHops: 1 });
    await limited.handOff("junior-web-developer");
    await limited.handOff("code-reviewer");
    expect(limited.host.launchedPrompts()).toHaveLength(1);
    expect((await limited.readTask()).needsHuman).toContain("limit of 1 role hops");

    await env.DB.prepare("DELETE FROM org_roles").run();
    const manual = await transitionFixture("junior-web-developer");
    await manual.request("/api/orgs/default/roles/code-reviewer", {
      method: "PATCH",
      body: JSON.stringify({ autonomy: "manual" }),
    });
    await manual.handOff("code-reviewer");
    expect(manual.host.launchedPrompts()).toHaveLength(0);
    expect((await manual.readTask()).needsHuman).toContain("manual autonomy");
  });

  it("does not start the next role once the task's approval is revoked", async () => {
    const fixture = await transitionFixture("junior-web-developer");
    await env.DB.prepare("UPDATE tasks SET pending_approval = 1 WHERE id = ?").bind(fixture.task.id).run();
    await fixture.handOff("code-reviewer");
    expect(fixture.host.launchedPrompts()).toHaveLength(0);
  });

  it("asks for a person when the next role cannot start", async () => {
    const fixture = await transitionFixture("junior-web-developer");
    await env.DB.prepare("DELETE FROM t3_project_mappings WHERE project_id = ?").bind(fixture.task.projectId).run();
    await fixture.handOff("code-reviewer");
    expect(fixture.host.launchedPrompts()).toHaveLength(0);
    expect((await fixture.readTask()).needsHuman).toContain("could not start");
  });

  it("keeps manual confirmation when automatic handoffs are off, and rejects invalid limits", async () => {
    const fixture = await transitionFixture("junior-web-developer", { automatic: false, maxHops: 10 });
    await fixture.handOff("code-reviewer");
    expect(fixture.host.launchedPrompts()).toHaveLength(0);
    expect((await fixture.readTask()).roleId).toBe(roleId("junior-web-developer"));
    const invalid = await fixture.request("/api/orgs/default/role-transitions", {
      method: "PUT",
      body: JSON.stringify({ automatic: true, maxHops: 0 }),
    });
    expect(invalid.status).toBe(400);
  });
});
