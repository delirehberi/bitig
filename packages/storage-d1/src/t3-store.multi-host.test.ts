import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import migration from "../migrations/0019_project_t3_threads.sql?raw";
import subagentMigration from "../migrations/0021_agent_run_subagents.sql?raw";
import gitMigration from "../migrations/0023_agent_run_git_metadata.sql?raw";
import requestMigration from "../migrations/0024_t3_run_requests.sql?raw";
import multiHostMigration from "../migrations/0025_multi_host_t3.sql?raw";
import workspaceRootMigration from "../migrations/0026_project_mapping_workspace_root.sql?raw";
import runOrchestrationMigration from "../migrations/0027_run_orchestration.sql?raw";
import projectThreadModeMigration from "../migrations/0037_project_t3_thread_mode.sql?raw";
import projectThreadManagementMigration from "../migrations/0038_project_t3_thread_management.sql?raw";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { T3D1Store } from "./t3-store";
import { AGENT_RUN_SETUP } from "./test-helpers/t3-store-schema";
import {
  LATER,
  PARENT_TASK_ID,
  PROJECT_ID,
  STARTED_AT,
  applyMigrations,
  applyPre0027Migrations,
  applyRunOrchestrationMigrations,
  runStatements,
} from "./test-helpers/t3-store-fixtures";

/** Records written before the multi-host migrations (no host_id, label, kind or projects_root). */
async function seedSingleHostRecords(): Promise<void> {
  await env.DB.prepare("INSERT INTO projects (id, org_id, name) VALUES (?, ?, ?)")
    .bind(PROJECT_ID, DEFAULT_ORGANISATION_ID, "Bitig")
    .run();
  await env.DB.prepare("INSERT INTO tasks (id, project_id, title) VALUES (?, ?, ?)")
    .bind(PARENT_TASK_ID, PROJECT_ID, "Migrate hosts")
    .run();
  await env.DB.prepare(
    `INSERT INTO t3_connections
        (id, org_id, mcp_url, issuer, client_id, encrypted_access_token, token_iv, scope, expires_at, connected_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      "default",
      DEFAULT_ORGANISATION_ID,
      "https://legacy-host.example.com/mcp",
      "https://legacy-host.example.com",
      "client-legacy",
      "cipher-legacy",
      "iv-legacy",
      "orchestration:read orchestration:operate",
      STARTED_AT + 86_400_000,
      STARTED_AT,
      STARTED_AT,
    )
    .run();
  await env.DB.prepare(
    `INSERT INTO t3_project_mappings (project_id, t3_project_id, t3_project_title, updated_at)
       VALUES (?, ?, ?, ?)`,
  )
    .bind(PROJECT_ID, "t3-legacy-proj", "Legacy Project", STARTED_AT)
    .run();
  await env.DB.prepare(
    `INSERT INTO agent_runs (id, task_id, t3_project_id, thread_id, state, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      "01a14ecf-281e-7436-8c52-a524c5fabe01",
      PARENT_TASK_ID,
      "t3-legacy-proj",
      "legacy-thread-1",
      "working",
      STARTED_AT,
      STARTED_AT,
    )
    .run();
  await env.DB.prepare(
    `INSERT INTO project_t3_threads (id, project_id, t3_project_id, thread_id, title, state, workspace_strategy, started_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      "01a14ecf-281e-7436-8c52-a524c5fabe02",
      PROJECT_ID,
      "t3-legacy-proj",
      "legacy-proj-thread-1",
      "Check env",
      "finished",
      "root",
      STARTED_AT,
      STARTED_AT,
    )
    .run();
  await env.DB.prepare(
    `INSERT INTO t3_run_requests (id, org_id, task_id, kind, payload, state, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind("req-legacy-1", DEFAULT_ORGANISATION_ID, PARENT_TASK_ID, "reply", "{}", "queued", STARTED_AT)
    .run();
}

describe("T3D1Store multi-host persistence and migration (BIT-147)", () => {
  it("migrates legacy single-host connections, mappings, runs, threads, and requests without data loss", async () => {
    await runStatements(AGENT_RUN_SETUP);
    await applyMigrations(migration, subagentMigration, gitMigration, requestMigration);

    await seedSingleHostRecords();

    // Apply migration 0025 and 0026
    await applyMigrations(multiHostMigration, workspaceRootMigration);
    await applyRunOrchestrationMigrations();

    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const conn = await store.getConnection();
    expect(conn).toMatchObject({
      id: "default",
      orgId: DEFAULT_ORGANISATION_ID,
      kind: "user",
      projectsRoot: "~/www",
      mcpUrl: "https://legacy-host.example.com/mcp",
    });

    const mapping = await store.getProjectMapping(PROJECT_ID);
    expect(mapping).toMatchObject({
      projectId: PROJECT_ID,
      hostId: "default",
      t3ProjectId: "t3-legacy-proj",
      t3ProjectTitle: "Legacy Project",
    });
    expect(mapping?.workspaceRoot).toBeUndefined();

    // Updating a host-bound mapping stores workspaceRoot, and omitting it on a same-project update preserves it
    const withFolder = await store.upsertProjectMapping({
      projectId: PROJECT_ID,
      hostId: "default",
      t3ProjectId: "t3-legacy-proj",
      t3ProjectTitle: "Legacy Project",
      workspaceRoot: "~/www/bitig",
      now: LATER,
    });
    expect(withFolder.workspaceRoot).toBe("~/www/bitig");
    const retitled = await store.upsertProjectMapping({
      projectId: PROJECT_ID,
      hostId: "default",
      t3ProjectId: "t3-legacy-proj",
      t3ProjectTitle: "Renamed Legacy Project",
      now: LATER + 1000,
    });
    expect(retitled).toMatchObject({
      t3ProjectTitle: "Renamed Legacy Project",
      workspaceRoot: "~/www/bitig",
    });

    const run = await store.getAgentRunByTaskId(PARENT_TASK_ID);
    expect(run).toMatchObject({
      taskId: PARENT_TASK_ID,
      hostId: "default",
      threadId: "legacy-thread-1",
    });

    const projThread = await store.getProjectThread(PROJECT_ID, "legacy-proj-thread-1");
    expect(projThread).toMatchObject({
      projectId: PROJECT_ID,
      hostId: "default",
      threadId: "legacy-proj-thread-1",
      mode: "work",
    });

    const claimedReq = await store.requests.claim(PARENT_TASK_ID, "claim-1", STARTED_AT);
    expect(claimedReq).toMatchObject({
      id: "req-legacy-1",
      host_id: "default",
    });
  });

  it("persists multiple hosts per organisation, updates host metadata/projectsRoot, and isolates tenants", async () => {
    await applyPre0027Migrations();
    await applyMigrations(runOrchestrationMigration, projectThreadModeMigration, projectThreadManagementMigration);

    const orgA = new T3D1Store(env.DB, "01a10000-0000-7000-8000-000000000011");
    const orgB = new T3D1Store(env.DB, "01a10000-0000-7000-8000-000000000022");

    const host1 = await orgA.saveConnection({
      label: "Laptop",
      kind: "user",
      mcpUrl: "https://laptop.example.com/mcp",
      issuer: "https://laptop.example.com",
      clientId: "c1",
      encryptedAccessToken: "enc-1",
      tokenIv: "iv-1",
      scope: "orchestration:read orchestration:operate",
      expiresAt: STARTED_AT + 100_000,
      now: STARTED_AT,
    });
    expect(host1).toMatchObject({
      label: "Laptop",
      kind: "user",
      projectsRoot: "~/www",
      mcpUrl: "https://laptop.example.com/mcp",
    });

    const host2 = await orgA.saveConnection({
      label: "Managed Container",
      kind: "container",
      mcpUrl: "https://container.example.com/mcp",
      issuer: "https://container.example.com",
      clientId: "c2",
      encryptedAccessToken: "enc-2",
      tokenIv: "iv-2",
      scope: "orchestration:read orchestration:operate",
      expiresAt: STARTED_AT + 200_000,
      now: LATER,
    });
    expect(host2).toMatchObject({
      label: "Managed Container",
      kind: "container",
      projectsRoot: "/var/www",
      mcpUrl: "https://container.example.com/mcp",
    });
    expect(host2.id).not.toBe(host1.id);

    // Org A has both hosts; Org B sees neither
    expect((await orgA.listConnections()).map((h) => h.id)).toEqual([host1.id, host2.id]);
    expect(await orgB.listConnections()).toEqual([]);
    expect(await orgB.getConnection(host1.id)).toBeUndefined();

    // Reauthorising host1 updates only host1 and preserves host2
    const reauthedHost1 = await orgA.saveConnection({
      id: host1.id,
      mcpUrl: "https://laptop.example.com/mcp",
      issuer: "https://laptop.example.com",
      clientId: "c1-new",
      encryptedAccessToken: "enc-1-refreshed",
      tokenIv: "iv-1-refreshed",
      scope: "orchestration:read orchestration:operate",
      expiresAt: STARTED_AT + 500_000,
      now: LATER + 1000,
    });
    expect(reauthedHost1.id).toBe(host1.id);
    expect(reauthedHost1.label).toBe("Laptop");
    expect((await orgA.getConnection(host2.id))?.encryptedAccessToken).toBe("enc-2");

    // Org B cannot overwrite Org A's hostId
    await expect(
      orgB.saveConnection({
        id: host1.id,
        mcpUrl: "https://evil.example.com/mcp",
        issuer: "https://evil.example.com",
        clientId: "evil",
        encryptedAccessToken: "evil",
        tokenIv: "evil",
        scope: "orchestration:read",
        expiresAt: LATER,
      }),
    ).rejects.toThrow(/another organisation/);

    // Updating host metadata and switching kind updates default projectsRoot when not customised
    const updatedHost1 = await orgA.updateConnection(host1.id, {
      label: "Containerized Laptop",
      kind: "container",
      now: LATER + 2000,
    });
    expect(updatedHost1).toMatchObject({
      id: host1.id,
      label: "Containerized Laptop",
      kind: "container",
      projectsRoot: "/var/www",
    });

    // Deleting host1 leaves host2 intact
    expect(await orgB.deleteConnection(host1.id)).toBe(false);
    expect(await orgA.deleteConnection(host1.id)).toBe(true);
    expect((await orgA.listConnections()).map((h) => h.id)).toEqual([host2.id]);
  });
});
