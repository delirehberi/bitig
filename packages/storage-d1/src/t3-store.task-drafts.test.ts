import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type ProposedTask } from "@bitig/core";
import { T3D1Store } from "./t3-store";
import {
  LATER,
  PROJECT_ID,
  STARTED_AT,
  runStatements,
  setupProjectThreads,
  threadInput,
} from "./test-helpers/t3-store-fixtures";

const TABLES = [
  "DROP TABLE IF EXISTS task_run_profiles",
  "DROP TABLE IF EXISTS tasks",
  `CREATE TABLE tasks (
    id text PRIMARY KEY, project_id, parent_id, title, description, status, is_public, due_date, priority, labels,
    "order", checklist, needs_human, pending_approval, depends_on, run_notification_level, source_thread_id, role_id,
    number, started_at, completed_at, created_by, started_by, completed_by, updated_by, activity, created_at, updated_at,
    UNIQUE (project_id, number)
  )`,
  `CREATE TABLE task_run_profiles (
    task_id text PRIMARY KEY, level_key, provider_instance_id, model, options, touches, parallel_safe, source, reason,
    confidence, updated_by, updated_at
  )`,
];

describe("T3D1Store task drafts (BIT-395)", () => {
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const schemaTask: ProposedTask = { id: defaultIdGenerator(), title: "Add schema", description: "" };
  const apiTask: ProposedTask = {
    id: defaultIdGenerator(),
    title: "Build the API",
    description: "",
    dependsOn: [schemaTask.id],
    runProfile: { effort: "high", reason: "Core path" },
  };

  beforeEach(async () => {
    await setupProjectThreads();
    await runStatements(TABLES);
  });

  async function saveProposal(tasks: ProposedTask[]) {
    const { id } = await store.saveProjectThread(threadInput());
    await store.updateProjectThread(PROJECT_ID, "thread-1", { taskProposal: { tasks }, distilledAt: STARTED_AT });
    return {
      projectId: PROJECT_ID,
      conversationId: id,
      distilledAt: STARTED_AT,
      proposal: { tasks },
      now: LATER,
    };
  }

  it("creates drafts with their proposed IDs once and marks the proposal created", async () => {
    const input = await saveProposal([schemaTask, apiTask]);

    const drafts = await store.createTaskDrafts(input);
    expect(drafts.map((task) => [task.id, task.number, task.pendingApproval])).toEqual([
      [schemaTask.id, 1, true],
      [apiTask.id, 2, true],
    ]);
    expect(await store.getTaskRunProfile(apiTask.id)).toMatchObject({ effort: "high", source: "agent" });
    expect((await store.getProjectThread(PROJECT_ID, "thread-1"))?.taskProposal?.createdAt).toBe(
      "2026-11-03T11:00:00.000Z",
    );
    expect(await store.createTaskDrafts(input)).toEqual([]);
  });

  it("creates nothing when a dependency no longer exists", async () => {
    const input = await saveProposal([apiTask]);

    await expect(store.createTaskDrafts(input)).rejects.toThrow("Unknown task");
    expect(await env.DB.prepare("SELECT count(*) AS n FROM tasks").first("n")).toBe(0);
  });

  it("captures a Distill reply only while its request is pending", async () => {
    await saveProposal([]);
    await store.updateProjectThread(PROJECT_ID, "thread-1", { distillRequestedAt: LATER });
    const capture = { ifDistillRequestedAt: LATER, distillRequestedAt: null, distillSummary: "Done." };

    expect(await store.updateProjectThread(PROJECT_ID, "thread-1", capture)).toMatchObject({ distillSummary: "Done." });
    expect(await store.updateProjectThread(PROJECT_ID, "thread-1", capture)).toBeUndefined();
  });
});
