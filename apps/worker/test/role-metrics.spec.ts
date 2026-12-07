import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, ROLE_TEMPLATE_SEEDS, defaultIdGenerator, type AgentRun } from "@bitig/core";
import { D1OrgRoleStore } from "@bitig/storage-d1";
import { submitTaskHandoff } from "../src/task-handoffs";
import { recordRunSummary } from "../src/t3/run-milestones";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { DEVELOPER, HANDOFF_PACKET, REVIEWER, handoffFixture } from "./helpers/handoff-fixture";

const options = () => ({ signal: new AbortController().signal });
const BOUNCE_PACKET = {
  ...HANDOFF_PACKET,
  status: "blocked" as const,
  summary: "Login accepts expired tokens",
  suggested_next_role: "junior-web-developer",
};

async function finish(
  fixture: Awaited<ReturnType<typeof handoffFixture>>,
  run: AgentRun,
  overrides: Partial<AgentRun>,
): Promise<void> {
  await recordRunSummary(fixture.deps, { ...run, state: "finished", ...overrides });
}

describe("role run metrics", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.prepare("DELETE FROM run_outcomes").run();
    // Role templates are seeded on first role load; stats join them, so seed them as a launch would.
    await new D1OrgRoleStore(env.DB, DEFAULT_ORGANISATION_ID).syncTemplates(ROLE_TEMPLATE_SEEDS, Date.now());
  });

  it("records a finished role run with its version, labels and timing, and filters stats by label", async () => {
    const fixture = await handoffFixture();
    await fixture.storage.updateTask(fixture.task.id, { labels: ["frontend"] });
    await finish(fixture, fixture.run, { roleTemplateVersion: 2, elapsedMs: 1500 });
    const other = await handoffFixture();
    await other.storage.updateTask(other.task.id, { labels: ["backend"] });
    await finish(other, other.run, { roleTemplateVersion: 3, elapsedMs: 500 });

    const all = await fixture.store.runOutcomes.statsByRoleVersion();
    expect(all).toEqual([
      { roleId: DEVELOPER.id, slug: DEVELOPER.slug, roleTemplateVersion: 2, runs: 1, bounces: 0, avgElapsedMs: 1500 },
      { roleId: DEVELOPER.id, slug: DEVELOPER.slug, roleTemplateVersion: 3, runs: 1, bounces: 0, avgElapsedMs: 500 },
    ]);
    expect(await fixture.store.runOutcomes.statsByRoleVersion("frontend")).toEqual([
      { roleId: DEVELOPER.id, slug: DEVELOPER.slug, roleTemplateVersion: 2, runs: 1, bounces: 0, avgElapsedMs: 1500 },
    ]);
  });

  it("ignores runs without a role and does not record runs that are still going", async () => {
    const fixture = await handoffFixture();
    const roleless: AgentRun = { ...fixture.run };
    delete roleless.roleId;
    await finish(fixture, roleless, { roleTemplateVersion: 1 });
    await recordRunSummary(fixture.deps, { ...fixture.run, state: "working" });
    expect(await fixture.store.runOutcomes.statsByRoleVersion()).toEqual([]);
  });

  it("keeps a run's bounce when the run's summary is recorded again", async () => {
    const fixture = await handoffFixture();
    await finish(fixture, fixture.run, { roleTemplateVersion: 1, elapsedMs: 1000 });
    expect(await fixture.store.runOutcomes.markBounced(fixture.run.id, "Missing tests")).toBe(true);
    await finish(fixture, fixture.run, { roleTemplateVersion: 1, elapsedMs: 2000 });
    const [stats] = await fixture.store.runOutcomes.statsByRoleVersion();
    expect(stats).toMatchObject({ runs: 1, bounces: 1, avgElapsedMs: 2000 });
  });

  it("counts a review that hands the developer's work back as a bounce of the developer's run", async () => {
    const fixture = await handoffFixture();
    await submitTaskHandoff(fixture.deps, { taskId: fixture.task.id, packet: HANDOFF_PACKET }, options());
    await finish(fixture, fixture.run, { roleTemplateVersion: 1, elapsedMs: 4000 });

    await fixture.storage.updateTask(fixture.task.id, { roleId: REVIEWER.id });
    await fixture.store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: fixture.task.id,
      t3ProjectId: "handoff-project",
      threadId: "reviewer-thread",
      state: "working",
      roleId: REVIEWER.id,
      roleTemplateVersion: 1,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });
    await submitTaskHandoff(fixture.deps, { taskId: fixture.task.id, packet: BOUNCE_PACKET }, options());

    const developerStats = (await fixture.store.runOutcomes.statsByRoleVersion()).find(
      (row) => row.roleId === DEVELOPER.id,
    );
    expect(developerStats).toMatchObject({ runs: 1, bounces: 1, avgElapsedMs: 4000 });
    expect(await fixture.store.runOutcomes.markBounced("unknown-run", "x")).toBe(false);
    const bounced = await env.DB.prepare("SELECT bounce_reason FROM run_outcomes WHERE role_id = ?")
      .bind(DEVELOPER.id)
      .first<{ bounce_reason: string }>();
    expect(bounced?.bounce_reason).toBe(BOUNCE_PACKET.summary);
  });

  it("serves per-role-version stats to org members and rejects an empty label filter", async () => {
    const fixture = await handoffFixture();
    await finish(fixture, fixture.run, { roleTemplateVersion: 1, elapsedMs: 1000 });
    const response = await fixture.request("/api/orgs/default/role-metrics?label=");
    expect(response.status).toBe(400);
    const ok = await fixture.request("/api/orgs/default/role-metrics");
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      roles: [
        {
          roleId: DEVELOPER.id,
          slug: DEVELOPER.slug,
          roleTemplateVersion: 1,
          runs: 1,
          bounces: 0,
          bounceRate: 0,
          avgElapsedMs: 1000,
        },
      ],
    });
  });
});
