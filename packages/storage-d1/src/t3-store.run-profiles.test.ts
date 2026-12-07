import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator } from "@bitig/core";
import {
  CHILD_TASK_ID,
  LATER,
  PARENT_TASK_ID,
  PROJECT_ID,
  STARTED_AT,
  applyPre0027Migrations,
  applyRunOrchestrationMigrations,
} from "./test-helpers/t3-store-fixtures";
import { T3D1Store } from "./t3-store";
import { CHILD_THREE_TASK_ID, CHILD_TWO_TASK_ID, ORG_B_ID, setupRunOrchestration } from "./test-helpers/t3-store-orchestration";

describe("T3D1Store run orchestration tables and stores (BIT-185)", () => {
  beforeEach(setupRunOrchestration);

  it("persists task_run_profiles, enforces manual > agent > router precedence, and scopes by organisation", async () => {
    const orgA = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const orgB = new T3D1Store(env.DB, ORG_B_ID);

    // 1. Router writes initial profile
    const routerProfile = await orgA.saveTaskRunProfile({
      taskId: CHILD_TASK_ID,
      level: "cheap",
      touches: ["packages/core/src/**"],
      parallelSafe: true,
      source: "router",
      reason: "Small schema change",
      confidence: 0.82,
      now: STARTED_AT,
    });
    expect(routerProfile).toMatchObject({
      taskId: CHILD_TASK_ID,
      level: "cheap",
      touches: ["packages/core/src/**"],
      parallelSafe: true,
      source: "router",
      reason: "Small schema change",
      confidence: 0.82,
    });

    // 2. Agent can overwrite router
    const agentProfile = await orgA.saveTaskRunProfile({
      taskId: CHILD_TASK_ID,
      level: "standard",
      touches: ["packages/storage-d1/src/**", "packages/storage-d1/migrations/**"],
      parallelSafe: false,
      source: "agent",
      reason: "Touches D1 migrations",
      updatedBy: "claude-umbrella",
      now: LATER,
    });
    expect(agentProfile).toMatchObject({
      level: "standard",
      source: "agent",
      parallelSafe: false,
      updatedBy: "claude-umbrella",
    });

    // 3. Router cannot overwrite agent
    const rejectedRouter = await orgA.saveTaskRunProfile({
      taskId: CHILD_TASK_ID,
      level: "cheap",
      source: "router",
      now: LATER + 500,
    });
    expect(rejectedRouter.level).toBe("standard");
    expect(rejectedRouter.source).toBe("agent");

    // 4. Manual can overwrite agent and preserves omitted fields (touches, parallelSafe)
    const manualProfile = await orgA.saveTaskRunProfile({
      taskId: CHILD_TASK_ID,
      level: "strong",
      selection: {
        providerInstanceId: "claudeAgent",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "max" }],
      },
      source: "manual",
      updatedBy: "emre",
      now: LATER + 1000,
    });
    expect(manualProfile).toMatchObject({
      level: "strong",
      selection: {
        providerInstanceId: "claudeAgent",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "max" }],
      },
      touches: ["packages/storage-d1/src/**", "packages/storage-d1/migrations/**"],
      parallelSafe: false,
      source: "manual",
      updatedBy: "emre",
    });

    // 5. Neither agent nor router can overwrite manual
    const rejectedAgent = await orgA.saveTaskRunProfile({
      taskId: CHILD_TASK_ID,
      level: "cheap",
      source: "agent",
      now: LATER + 2000,
    });
    expect(rejectedAgent.level).toBe("strong");
    expect(rejectedAgent.source).toBe("manual");

    // 6. Org B cannot read, list, update, or delete Org A's task profile
    expect(await orgB.getTaskRunProfile(CHILD_TASK_ID)).toBeUndefined();
    expect(await orgB.listTaskRunProfiles(PROJECT_ID)).toEqual([]);
    await expect(
      orgB.saveTaskRunProfile({ taskId: CHILD_TASK_ID, level: "cheap", source: "manual" }),
    ).rejects.toThrow(/task/);
    expect(await orgB.deleteTaskRunProfile(CHILD_TASK_ID)).toBe(false);
    expect(await orgA.listTaskRunProfiles(PROJECT_ID)).toHaveLength(1);
  });

  it("persists project_run_settings with defaults, glob normalization, level validation, and org scoping", async () => {
    const orgA = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    const orgB = new T3D1Store(env.DB, ORG_B_ID);

    // Defaults when not yet written
    const defaults = await orgA.getProjectRunSettings(PROJECT_ID);
    expect(defaults).toEqual({
      projectId: PROJECT_ID,
      serialPaths: [],
      maxParallelChildren: 3,
    });

    // Upsert settings
    const updated = await orgA.upsertProjectRunSettings(PROJECT_ID, {
      defaultRunLevel: "standard",
      serialPaths: ["./packages/storage-d1/migrations/**", "pnpm-lock.yaml"],
      maxParallelChildren: 5,
      now: STARTED_AT,
    });
    expect(updated).toEqual({
      projectId: PROJECT_ID,
      defaultRunLevel: "standard",
      serialPaths: ["packages/storage-d1/migrations/**", "pnpm-lock.yaml"],
      maxParallelChildren: 5,
      updatedAt: "2026-11-03T10:00:00.000Z",
    });

    // Rejects unknown run level
    await expect(
      orgA.upsertProjectRunSettings(PROJECT_ID, { defaultRunLevel: "unknown-level" }),
    ).rejects.toThrow(/does not exist/);

    // Org B cannot read or mutate Org A's project run settings
    expect(await orgB.getProjectRunSettings(PROJECT_ID)).toBeUndefined();
    await expect(
      orgB.upsertProjectRunSettings(PROJECT_ID, { maxParallelChildren: 1 }),
    ).rejects.toThrow(/project/);
    expect(await orgB.deleteProjectRunSettings(PROJECT_ID)).toBe(false);
  });

  it("tracks multiple waiting children in agent_run_children, enforces single-flight claim, and migrates existing waiting_for_task_id rows", async () => {
    // First test the SQL migration of existing agent_runs.waiting_for_task_id rows
    await applyPre0027Migrations();
    await env.DB.prepare("INSERT INTO projects (id, org_id, name) VALUES (?, ?, ?)")
      .bind(PROJECT_ID, DEFAULT_ORGANISATION_ID, "Bitig")
      .run();
    await env.DB.prepare(
      "INSERT INTO tasks (id, project_id, title, status, needs_human, completed_at) VALUES (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?), (?, ?, ?, ?, ?, ?)",
    )
      .bind(
        PARENT_TASK_ID,
        PROJECT_ID,
        "Umbrella 1",
        "in_progress",
        null,
        null,
        CHILD_TASK_ID,
        PROJECT_ID,
        "Running Child",
        "in_progress",
        null,
        null,
        CHILD_TWO_TASK_ID,
        PROJECT_ID,
        "Umbrella 2",
        "in_progress",
        null,
        null,
        CHILD_THREE_TASK_ID,
        PROJECT_ID,
        "Completed Child",
        "done",
        null,
        LATER,
      )
      .run();

    // Umbrella 1 waits on Running Child (with branch and head_sha); Umbrella 2 waits on Completed Child
    await env.DB.prepare(
      `INSERT INTO agent_runs (id, task_id, host_id, t3_project_id, thread_id, state, waiting_for_task_id, started_at, updated_at)
       VALUES (?, ?, 'default', 't3-proj', 'thread-u1', 'waiting_subagent', ?, ?, ?),
              (?, ?, 'default', 't3-proj', 'thread-u2', 'waiting_subagent', ?, ?, ?)`,
    )
      .bind(
        defaultIdGenerator(),
        PARENT_TASK_ID,
        CHILD_TASK_ID,
        STARTED_AT,
        STARTED_AT,
        defaultIdGenerator(),
        CHILD_TWO_TASK_ID,
        CHILD_THREE_TASK_ID,
        STARTED_AT,
        LATER,
      )
      .run();
    await env.DB.prepare(
      `INSERT INTO agent_runs (id, task_id, host_id, t3_project_id, thread_id, state, parent_task_id, branch, head_sha, started_at, updated_at)
       VALUES (?, ?, 'default', 't3-proj', 'thread-c1', 'working', ?, 'feat/child-1', ?, ?, ?)`,
    )
      .bind(
        defaultIdGenerator(),
        CHILD_TASK_ID,
        PARENT_TASK_ID,
        "a".repeat(40),
        STARTED_AT + 100,
        STARTED_AT + 200,
      )
      .run();

    await applyRunOrchestrationMigrations();

    const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);

    // Existing waiting_for_task_id column stays readable for #BIT-189 transition
    expect((await store.getAgentRunByTaskId(PARENT_TASK_ID))?.waitingForTaskId).toBe(CHILD_TASK_ID);

    // Migrated rows in agent_run_children
    const migratedU1 = await store.listAgentRunChildren(PARENT_TASK_ID);
    expect(migratedU1).toEqual([
      {
        parentTaskId: PARENT_TASK_ID,
        childTaskId: CHILD_TASK_ID,
        state: "running",
        branch: "feat/child-1",
        headSha: "a".repeat(40),
        startedAt: new Date(STARTED_AT + 100).toISOString(),
      },
    ]);
    const migratedU2 = await store.listAgentRunChildren(CHILD_TWO_TASK_ID);
    expect(migratedU2).toEqual([
      {
        parentTaskId: CHILD_TWO_TASK_ID,
        childTaskId: CHILD_THREE_TASK_ID,
        state: "done",
        startedAt: new Date(LATER).toISOString(),
        finishedAt: new Date(LATER).toISOString(),
      },
    ]);

    // Umbrella 1 can add multiple parallel children
    const child2 = await store.addAgentRunChild({
      parentTaskId: PARENT_TASK_ID,
      childTaskId: CHILD_TWO_TASK_ID,
      state: "running",
      branch: "feat/child-2",
      startedAt: STARTED_AT + 300,
    });
    const child3 = await store.addAgentRunChild({
      parentTaskId: PARENT_TASK_ID,
      childTaskId: CHILD_THREE_TASK_ID,
      state: "running",
      branch: "feat/child-3",
      startedAt: STARTED_AT + 400,
    });
    expect(child2.state).toBe("running");
    expect(child3.state).toBe("running");

    const allChildren = await store.listAgentRunChildren(PARENT_TASK_ID);
    expect(allChildren.map((c) => c.childTaskId)).toEqual([
      CHILD_TASK_ID,
      CHILD_TWO_TASK_ID,
      CHILD_THREE_TASK_ID,
    ]);
    expect((await store.listAgentRunParentsForChild(CHILD_TWO_TASK_ID)).map((c) => c.parentTaskId)).toEqual([
      PARENT_TASK_ID,
    ]);

    // Single-flight claim transitions running child to done once
    const claimed = await store.claimAgentRunChild(PARENT_TASK_ID, CHILD_TASK_ID, {
      state: "done",
      headSha: "b".repeat(40),
      now: LATER,
    });
    expect(claimed).toMatchObject({
      parentTaskId: PARENT_TASK_ID,
      childTaskId: CHILD_TASK_ID,
      state: "done",
      branch: "feat/child-1",
      headSha: "b".repeat(40),
      finishedAt: new Date(LATER).toISOString(),
    });
    expect(
      await store.claimAgentRunChild(PARENT_TASK_ID, CHILD_TASK_ID, {
        state: "done",
        now: LATER + 100,
      }),
    ).toBeUndefined();

    // Record merge on completed child
    const merged = await store.recordAgentRunChildMerge(PARENT_TASK_ID, CHILD_TASK_ID, {
      mergedSha: "c".repeat(40),
      mergedAt: LATER + 500,
    });
    expect(merged).toMatchObject({
      mergedSha: "c".repeat(40),
      mergedAt: new Date(LATER + 500).toISOString(),
    });

    // Update child2 to needs_human
    const paused = await store.updateAgentRunChild(PARENT_TASK_ID, CHILD_TWO_TASK_ID, {
      state: "needs_human",
      now: LATER + 600,
    });
    expect(paused?.state).toBe("needs_human");
    expect(paused?.finishedAt).toBe(new Date(LATER + 600).toISOString());
  });
});
