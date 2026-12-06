import { env } from "cloudflare:workers";
import { describe, expect, it, beforeEach } from "vitest";
import { drizzle } from "drizzle-orm/d1";
import { D1Storage, findWebhookOrgId } from "./d1-storage";
import * as schema from "./schema";

const STATEMENTS = [
  "DROP TABLE IF EXISTS `feedback_entries`",
  "DROP TABLE IF EXISTS `feedback_forms`",
  "DROP TABLE IF EXISTS `webhooks`",
  "DROP TABLE IF EXISTS `attachments`",
  "DROP TABLE IF EXISTS `checkpoints`",
  "DROP TABLE IF EXISTS `comments`",
  "DROP TABLE IF EXISTS `tasks`",
  "DROP TABLE IF EXISTS `projects`",
  `CREATE TABLE \`projects\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL,
    \`name\` text NOT NULL,
    \`description\` text DEFAULT '' NOT NULL,
    \`kind\` text DEFAULT 'hobby' NOT NULL,
    \`resources\` text,
    \`key\` text,
    \`archived\` integer,
    \`run_notification_level\` text,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL
  )`,
  "CREATE INDEX `projects_org_id_idx` ON `projects` (`org_id`)",
  "CREATE UNIQUE INDEX `projects_org_key_unique` ON `projects` (`org_id`, `key`)",
  `CREATE TABLE \`tasks\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`project_id\` text NOT NULL,
    \`title\` text NOT NULL,
    \`description\` text DEFAULT '' NOT NULL,
    \`status\` text DEFAULT 'todo' NOT NULL,
    \`is_public\` integer DEFAULT 0 NOT NULL,
    \`due_date\` text,
    \`priority\` text,
    \`labels\` text,
    \`order\` real,
    \`checklist\` text,
    \`needs_human\` text,
    \`pending_approval\` integer,
    \`depends_on\` text,
    \`run_notification_level\` text,
    \`source_thread_id\` text,
    \`role_id\` text,
    \`parent_id\` text,
    \`number\` integer,
    \`started_at\` integer,
    \`completed_at\` integer,
    \`created_by\` text,
    \`started_by\` text,
    \`completed_by\` text,
    \`updated_by\` text,
    \`activity\` text,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `tasks_project_id_idx` ON `tasks` (`project_id`)",
  "CREATE INDEX `tasks_parent_id_idx` ON `tasks` (`parent_id`)",
  "CREATE INDEX `tasks_status_idx` ON `tasks` (`status`)",
  "CREATE INDEX `tasks_order_idx` ON `tasks` (`order`)",
  "CREATE UNIQUE INDEX `tasks_project_number_idx` ON `tasks` (`project_id`,`number`)",
  `CREATE TABLE \`comments\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`task_id\` text NOT NULL,
    \`body\` text NOT NULL,
    \`author_type\` text NOT NULL,
    \`author\` text,
    \`author_id\` text,
    \`author_avatar_url\` text,
    \`created_at\` integer NOT NULL,
    FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `comments_task_id_idx` ON `comments` (`task_id`)",
  `CREATE TABLE \`attachments\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`task_id\` text NOT NULL,
    \`name\` text NOT NULL,
    \`mime_type\` text NOT NULL,
    \`size\` integer NOT NULL,
    \`created_at\` integer NOT NULL,
    \`created_by\` text,
    FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `attachments_task_id_idx` ON `attachments` (`task_id`)",
  "CREATE TABLE `checkpoints` (`id` text PRIMARY KEY NOT NULL, `task_id` text NOT NULL, `step_index` integer NOT NULL, `status` text NOT NULL, `state_snapshot` text NOT NULL, `created_at` integer NOT NULL, `created_by` text, FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade)",
  "CREATE UNIQUE INDEX `checkpoints_task_step_idx` ON `checkpoints` (`task_id`,`step_index`)",
  `CREATE TABLE \`webhooks\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`project_id\` text NOT NULL,
    \`name\` text NOT NULL,
    \`provider\` text DEFAULT 'generic' NOT NULL,
    \`token\` text NOT NULL,
    \`enabled\` integer DEFAULT 1 NOT NULL,
    \`mapping\` text,
    \`default_priority\` text,
    \`default_labels\` text,
    \`trigger_count\` integer DEFAULT 0 NOT NULL,
    \`last_triggered_at\` integer,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `webhooks_project_id_idx` ON `webhooks` (`project_id`)",
  "CREATE UNIQUE INDEX `webhooks_token_idx` ON `webhooks` (`token`)",
  `CREATE TABLE \`feedback_forms\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL,
    \`project_id\` text NOT NULL,
    \`public_id\` text NOT NULL,
    \`name\` text NOT NULL,
    \`title\` text NOT NULL,
    \`intro\` text DEFAULT '' NOT NULL,
    \`enabled\` integer DEFAULT 1 NOT NULL,
    \`fields\` text NOT NULL,
    \`allowed_origins\` text NOT NULL,
    \`turnstile\` integer DEFAULT 1 NOT NULL,
    \`default_labels\` text,
    \`default_priority\` text,
    \`thank_you_text\` text DEFAULT 'Thank you for your feedback.' NOT NULL,
    \`accent_color\` text,
    \`banned_words\` text,
    \`submission_count\` integer DEFAULT 0 NOT NULL,
    \`last_submitted_at\` integer,
    \`created_by\` text,
    \`created_at\` integer NOT NULL,
    \`updated_at\` integer NOT NULL,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE UNIQUE INDEX `feedback_forms_public_id_unique` ON `feedback_forms` (`public_id`)",
  "CREATE INDEX `feedback_forms_org_id_idx` ON `feedback_forms` (`org_id`)",
  "CREATE INDEX `feedback_forms_project_id_idx` ON `feedback_forms` (`project_id`)",
  `CREATE TABLE \`feedback_entries\` (
    \`id\` text PRIMARY KEY NOT NULL,
    \`task_id\` text,
    \`form_id\` text NOT NULL,
    \`org_id\` text DEFAULT '01a10000-0000-7000-8000-000000000001' NOT NULL,
    \`project_id\` text NOT NULL,
    \`outcome\` text DEFAULT 'pending' NOT NULL,
    \`category\` text,
    \`submitter_email\` text,
    \`submitter_name\` text,
    \`page_url\` text,
    \`ip_hash\` text,
    \`body_hash\` text,
    \`user_agent\` text,
    \`spam_score\` integer DEFAULT 0 NOT NULL,
    \`reviewed_by\` text,
    \`reviewed_at\` integer,
    \`created_at\` integer NOT NULL,
    FOREIGN KEY (\`task_id\`) REFERENCES \`tasks\`(\`id\`) ON UPDATE no action ON DELETE set null,
    FOREIGN KEY (\`form_id\`) REFERENCES \`feedback_forms\`(\`id\`) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (\`project_id\`) REFERENCES \`projects\`(\`id\`) ON UPDATE no action ON DELETE cascade
  )`,
  "CREATE INDEX `feedback_entries_form_outcome_idx` ON `feedback_entries` (`form_id`, `outcome`)",
  "CREATE INDEX `feedback_entries_task_id_idx` ON `feedback_entries` (`task_id`)",
  "CREATE INDEX `feedback_entries_duplicate_idx` ON `feedback_entries` (`form_id`, `ip_hash`, `body_hash`, `created_at`)",
];

describe("D1Storage extra tests", () => {
  beforeEach(async () => {
    await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
  });

  it("can be constructed with options object or raw D1Database", async () => {
    const storageFromRaw = new D1Storage(env.DB);
    const p1 = await storageFromRaw.createProject({ name: "From Raw" });
    expect(p1.name).toBe("From Raw");

    const storageFromOpts = new D1Storage({ db: env.DB });
    const p2 = await storageFromOpts.createProject({ name: "From Opts" });
    expect(p2.name).toBe("From Opts");

    const drizzleDb = drizzle(env.DB, { schema });
    const storageFromDrizzle = new D1Storage({ db: drizzleDb });
    const p3 = await storageFromDrizzle.createProject({ name: "From Drizzle" });
    expect(p3.name).toBe("From Drizzle");
  });

  it("resolves a webhook token to its owning organisation from any organisation's storage", async () => {
    const owner = new D1Storage({ db: env.DB, orgId: "01a10000-0000-7000-8000-0000000000aa" });
    const project = await owner.createProject({ name: "Hooks" });
    const webhook = await owner.createWebhook({ projectId: project.id, name: "CI" });
    const other = new D1Storage(env.DB);

    expect(await other.findWebhookOrgId(webhook.token)).toBe(owner.orgId);
    expect(await findWebhookOrgId(env.DB, webhook.token)).toBe(owner.orgId);
    expect(await findWebhookOrgId(env.DB, "unknown-token-value-0000000000000000")).toBeNull();
    expect(await findWebhookOrgId(env.DB, "")).toBeNull();
    expect(await other.getWebhookByToken(webhook.token)).toBeNull();
  });

  it("cascades task deletion when project is deleted", async () => {
    const storage = new D1Storage(env.DB);
    const proj = await storage.createProject({ name: "Cascade Project" });
    const task = await storage.saveTask({ projectId: proj.id, title: "Cascade Task" });

    expect(await storage.getTask(task.id)).not.toBeNull();
    await storage.deleteProject(proj.id);
    expect(await storage.getProject(proj.id)).toBeNull();
    expect(await storage.getTask(task.id)).toBeNull();
  });

  it("assigns distinct sequential numbers when tasks are saved or moved concurrently", async () => {
    const storage = new D1Storage(env.DB);
    const proj = await storage.createProject({ name: "Concurrent Project", key: "ULA" });
    const otherProj = await storage.createProject({ name: "Other Project", key: "OTH" });

    const created = await Promise.all([
      storage.saveTask({ projectId: proj.id, title: "Task A" }),
      storage.saveTask({ projectId: proj.id, title: "Task B" }),
      storage.saveTask({ projectId: proj.id, title: "Task C" }),
      storage.saveTask({ projectId: proj.id, title: "Task D" }),
    ]);

    expect(created.map((t) => t.number).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([1, 2, 3, 4]);

    const otherTasks = await Promise.all([
      storage.saveTask({ projectId: otherProj.id, title: "Move 1" }),
      storage.saveTask({ projectId: otherProj.id, title: "Move 2" }),
      storage.saveTask({ projectId: otherProj.id, title: "Move 3" }),
    ]);

    const moved = await Promise.all(otherTasks.map((t) => storage.updateTask(t.id, { projectId: proj.id })));

    expect(moved.map((t) => t.number).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([5, 6, 7]);
  });

  it("enforces atomic parentId containment, delete rejection, and project-move guards in SQL", async () => {
    const storage = new D1Storage(env.DB);
    const projA = await storage.createProject({ name: "Proj A" });
    const projB = await storage.createProject({ name: "Proj B" });
    const parent = await storage.saveTask({ projectId: projA.id, title: "Parent" });
    const child = await storage.saveTask({ projectId: projA.id, title: "Child", parentId: parent.id });
    const grandchild = await storage.saveTask({ projectId: projA.id, title: "Grandchild", parentId: child.id });

    // Deleting parent leaves attachments and children completely untouched when rejected
    await storage.addAttachment({ taskId: parent.id, name: "keep.txt", data: "keep" });
    await expect(storage.deleteTask(parent.id)).rejects.toThrow(/child/i);
    expect(await storage.getTask(parent.id)).not.toBeNull();
    expect((await storage.getAttachments(parent.id)).map((a) => a.name)).toEqual(["keep.txt"]);

    // Cycle detection in SQL WITH RECURSIVE prevents grandchild -> parent cycle
    await expect(storage.updateTask(parent.id, { parentId: grandchild.id })).rejects.toThrow(/cycle/i);

    // Cross-project move blocked when task has a parent or children
    await expect(storage.updateTask(child.id, { projectId: projB.id })).rejects.toThrow(/parent/i);
    await expect(storage.updateTask(parent.id, { projectId: projB.id })).rejects.toThrow(/child/i);

    // Concurrent race between deleting a parent and attaching a child leaves consistent state
    const leaf = await storage.saveTask({ projectId: projA.id, title: "Leaf" });
    const [attachResult, deleteResult] = await Promise.allSettled([
      storage.saveTask({ projectId: projA.id, title: "Race Child", parentId: leaf.id }),
      storage.deleteTask(leaf.id),
    ]);
    const leafAfter = await storage.getTask(leaf.id);
    if (leafAfter === null) {
      expect(deleteResult.status).toBe("fulfilled");
      expect(attachResult.status).toBe("rejected");
    } else {
      expect(attachResult.status).toBe("fulfilled");
      expect(deleteResult.status).toBe("rejected");
    }
  });
});
