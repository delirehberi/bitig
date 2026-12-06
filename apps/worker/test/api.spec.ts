import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Comment, Project, Task, TaskWithCode, Webhook } from "@bitig/core";
import { TEST_AUTH_HEADER } from "./constants";

const BASE_URL = "https://bitig.test";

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

function apiRequest(path: string, init?: RequestInit): Promise<Response> {
  const headers = new Headers(init?.headers);
  if (!headers.has("Authorization")) {
    headers.set("Authorization", TEST_AUTH_HEADER);
  }
  return exports.default.fetch(new Request(`${BASE_URL}${path}`, { ...init, headers }));
}

describe("Basic Authentication", () => {
  it("rejects unauthenticated requests to /api/projects with 401", async () => {
    const res = await exports.default.fetch(new Request(`${BASE_URL}/api/projects`));
    expect(res.status).toBe(401);
    // No Basic challenge, so browsers never show their native login prompt.
    expect(res.headers.get("www-authenticate")).toBeNull();
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects requests with invalid credentials", async () => {
    const invalidAuth = `Basic ${btoa("admin:wrongpassword")}`;
    const res = await exports.default.fetch(
      new Request(`${BASE_URL}/api/projects`, {
        headers: { Authorization: invalidAuth },
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it("rejects requests with malformed Authorization header", async () => {
    const res = await exports.default.fetch(
      new Request(`${BASE_URL}/api/projects`, {
        headers: { Authorization: "Bearer something" },
      }),
    );
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });
});

describe("REST API: Projects", () => {
  beforeEach(async () => {
    await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
  });

  it("starts with empty list", async () => {
    const res = await apiRequest("/api/projects");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  it("creates a project with defaults and retrieves it", async () => {
    const createRes = await apiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Work" }),
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json<Project>();
    expect(created.name).toBe("Work");
    expect(created.kind).toBe("hobby");
    expect(created.description).toBe("");

    const getRes = await apiRequest(`/api/projects/${created.id}`);
    expect(getRes.status).toBe(200);
    expect(await getRes.json<Project>()).toEqual(created);

    const listRes = await apiRequest("/api/projects");
    expect(listRes.status).toBe(200);
    expect(await listRes.json<Project[]>()).toEqual([created]);
  });

  it("rejects invalid project input", async () => {
    const res = await apiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "   " }),
    });
    expect(res.status).toBe(400);
    const body = await res.json<{ error: string }>();
    expect(body.error).toBe("validation_error");
  });

  it("returns 404 for missing project", async () => {
    const res = await apiRequest("/api/projects/01940000-0000-7000-8fff-ffffffffffff");
    expect(res.status).toBe(404);
  });

  it("updates and deletes a project", async () => {
    const createRes = await apiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Initial", kind: "personal" }),
    });
    const created = await createRes.json<Project>();

    const updateRes = await apiRequest(`/api/projects/${created.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Updated" }),
    });
    expect(updateRes.status).toBe(200);
    const updated = await updateRes.json<Project>();
    expect(updated.name).toBe("Updated");
    expect(updated.kind).toBe("personal");

    const deleteRes = await apiRequest(`/api/projects/${created.id}`, {
      method: "DELETE",
    });
    expect(deleteRes.status).toBe(204);

    const getRes = await apiRequest(`/api/projects/${created.id}`);
    expect(getRes.status).toBe(404);
  });
});

describe("REST API: Tasks", () => {
  beforeEach(async () => {
    await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
  });

  it.each(["todo", "in_progress", "done", "archived"] as const)("returns %s to Backlog through the REST API", async (status) => {
    async function send(path: string, method: string, body: unknown): Promise<Response> {
      return apiRequest(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    }
    const project = await (await send("/api/projects", "POST", { name: "Backlog project" })).json<Project>();
    const blocker = await (await send("/api/tasks", "POST", { projectId: project.id, title: "Unfinished dependency" })).json<Task>();
    const task = await (await send("/api/tasks", "POST", { projectId: project.id, title: "Return task", status })).json<Task>();
    const response = await send(`/api/tasks/${task.id}`, "PATCH", { pendingApproval: true, status: "done", dependsOn: [blocker.id], order: 2 });
    expect(response.status).toBe(200);
    const updated = await response.json<Task>();
    expect(updated).toMatchObject({ status: "todo", pendingApproval: true, order: 2, dependsOn: [blocker.id] });
    expect(updated).not.toHaveProperty("startedAt");
    expect(updated).not.toHaveProperty("completedAt");
    expect(await (await apiRequest(`/api/tasks/${task.id}`)).json<Task>()).toEqual(updated);
  });

  it("creates, filters, completes and deletes tasks", async () => {
    const pRes = await apiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Main Project" }),
    });
    const project = await pRes.json<Project>();

    const taskRes = await apiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Test Task",
        priority: "urgent",
      }),
    });
    expect(taskRes.status).toBe(201);
    const task = await taskRes.json<Task>();
    expect(task.title).toBe("Test Task");
    expect(task.status).toBe("todo");
    expect(task.priority).toBe("urgent");

    // Filter by project
    const filteredRes = await apiRequest(`/api/tasks?projectId=${project.id}`);
    expect(filteredRes.status).toBe(200);
    expect(await filteredRes.json<Task[]>()).toEqual([task]);

    // Complete task
    const completeRes = await apiRequest(`/api/tasks/${task.id}/complete`, {
      method: "POST",
    });
    expect(completeRes.status).toBe(200);
    const completed = await completeRes.json<Task>();
    expect(completed.status).toBe("done");

    // Patch task
    const patchRes = await apiRequest(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Patched Title" }),
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json<Task>();
    expect(patched.title).toBe("Patched Title");

    // Delete task
    const deleteRes = await apiRequest(`/api/tasks/${task.id}`, {
      method: "DELETE",
    });
    expect(deleteRes.status).toBe(204);

    const getRes = await apiRequest(`/api/tasks/${task.id}`);
    expect(getRes.status).toBe(404);
  });

  it("returns a task's mention links", async () => {
    async function post<T>(path: string, body: unknown): Promise<T> {
      const res = await apiRequest(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return res.json<T>();
    }
    const project = await post<Project>("/api/projects", { name: "Bitig", key: "BIT" });
    const first = await post<Task>("/api/tasks", { projectId: project.id, title: "Schema" });
    const second = await post<Task>("/api/tasks", { projectId: project.id, title: "Signup", description: "After #BIT-1" });
    await post(`/api/tasks/${first.id}/comments`, { body: "Unblocks #BIT-2" });

    const res = await apiRequest(`/api/tasks/${first.id}/links`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      mentions: [{ id: second.id, code: "BIT-2", title: "Signup", status: "todo" }],
      mentionedIn: [{ id: second.id, code: "BIT-2", title: "Signup", status: "todo" }],
    });
    expect((await apiRequest("/api/tasks/01940000-0000-7000-8000-0000000000ff/links")).status).toBe(404);
  });

  it("refuses to start or complete a blocked task unless a person overrides, and logs the override", async () => {
    async function send(path: string, method: string, body?: unknown): Promise<Response> {
      return apiRequest(path, {
        method,
        headers: { "Content-Type": "application/json", "X-Bitig-Actor": "emre" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    }
    const project = await (await send("/api/projects", "POST", { name: "Bitig", key: "BIT" })).json<Project>();
    const first = await (await send("/api/tasks", "POST", { projectId: project.id, title: "Schema" })).json<Task>();
    const blocked = await (
      await send("/api/tasks", "POST", { projectId: project.id, title: "Signup", dependsOn: [first.id] })
    ).json<Task>();

    const refusedCreate = await send("/api/tasks", "POST", {
      projectId: project.id,
      title: "Docs",
      status: "done",
      dependsOn: [first.id],
    });
    expect(refusedCreate.status).toBe(400);

    const refusedStart = await send(`/api/tasks/${blocked.id}`, "PATCH", { status: "in_progress" });
    expect(refusedStart.status).toBe(400);
    const refusal = await refusedStart.json<{ message: string; details: { params?: { blockedBy?: string[] } }[] }>();
    expect(refusal.message).toContain("blocked by unfinished dependencies: BIT-1");
    expect(refusal.details[0]?.params?.blockedBy).toEqual(["BIT-1"]);
    expect((await send(`/api/tasks/${blocked.id}/complete`, "POST")).status).toBe(400);
    expect((await (await send(`/api/tasks/${blocked.id}`, "GET")).json<Task>()).status).toBe("todo");

    const startedRes = await send(`/api/tasks/${blocked.id}?overrideBlocked=true`, "PATCH", { status: "in_progress" });
    expect(startedRes.status).toBe(200);
    const started = await startedRes.json<Task>();
    expect(started.status).toBe("in_progress");
    expect(started.activity?.slice(-2)).toEqual([
      {
        action: "dependency_override",
        actor: "emre",
        timestamp: started.updatedAt,
        fromStatus: "todo",
        toStatus: "in_progress",
        blockedBy: ["BIT-1"],
      },
      {
        action: "status_changed",
        actor: "emre",
        timestamp: started.updatedAt,
        fromStatus: "todo",
        toStatus: "in_progress",
      },
    ]);

    const completedRes = await send(`/api/tasks/${blocked.id}/complete?overrideBlocked=true`, "POST");
    expect(completedRes.status).toBe(200);
    const completed = await completedRes.json<Task>();
    expect(completed.status).toBe("done");
    expect(completed.activity?.at(-2)).toMatchObject({ action: "dependency_override", toStatus: "done" });

    // Once the dependency is done nothing is overridden, so nothing extra is logged
    const free = await (
      await send("/api/tasks", "POST", { projectId: project.id, title: "Docs", dependsOn: [first.id] })
    ).json<Task>();
    await send(`/api/tasks/${first.id}/complete`, "POST");
    const done = await (await send(`/api/tasks/${free.id}/complete?overrideBlocked=true`, "POST")).json<Task>();
    expect(done.activity?.map((entry) => entry.action)).toEqual(["created", "completed"]);
  });

  it("cascades task deletion when project is deleted", async () => {
    const pRes = await apiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "To Delete" }),
    });
    const project = await pRes.json<Project>();

    const taskRes = await apiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: project.id,
        title: "Will be deleted",
      }),
    });
    const task = await taskRes.json<Task>();

    await apiRequest(`/api/projects/${project.id}`, { method: "DELETE" });

    const getTaskRes = await apiRequest(`/api/tasks/${task.id}`);
    expect(getTaskRes.status).toBe(404);
  });
});

describe("REST API: Comments", () => {
  beforeEach(async () => {
    await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
  });

  async function postJson(path: string, body: unknown): Promise<Response> {
    return apiRequest(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("adds, lists and deletes a task's comments", async () => {
    const project = await (await postJson("/api/projects", { name: "Work" })).json<Project>();
    const task = await (await postJson("/api/tasks", { projectId: project.id, title: "Needs a key" })).json<Task>();

    const addRes = await postJson(`/api/tasks/${task.id}/comments`, {
      body: "Which key?",
      authorType: "agent",
      author: "claude",
    });
    expect(addRes.status).toBe(201);
    const comment = await addRes.json<Comment>();
    expect(comment).toMatchObject({ taskId: task.id, body: "Which key?", authorType: "agent", author: "claude" });

    expect((await postJson(`/api/tasks/${task.id}/comments`, { body: " " })).status).toBe(400);
    expect((await postJson(`/api/tasks/${task.id}/comments`, { body: "x", taskId: task.id })).status).toBe(400);
    expect((await postJson("/api/tasks/01940000-0000-7000-8fff-ffffffffffff/comments", { body: "x" })).status).toBe(404);

    const listRes = await apiRequest(`/api/tasks/${task.id}/comments`);
    expect(await listRes.json<Comment[]>()).toEqual([comment]);

    expect((await apiRequest(`/api/comments/${comment.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await apiRequest(`/api/comments/${comment.id}`, { method: "DELETE" })).status).toBe(404);
    expect(await (await apiRequest(`/api/tasks/${task.id}/comments`)).json<Comment[]>()).toEqual([]);
  });

  it("uploads, lists, downloads and deletes task attachments via multipart and JSON", async () => {
    const project = await (await postJson("/api/projects", { name: "Work" })).json<Project>();
    const task = await (await postJson("/api/tasks", { projectId: project.id, title: "Has files" })).json<Task>();

    const formData = new FormData();
    formData.append("file", new File(["# Plan\n\nShip it.\n"], "plan.md", { type: "text/markdown" }));
    const uploadRes = await apiRequest(`/api/tasks/${task.id}/attachments`, {
      method: "POST",
      headers: { Origin: BASE_URL },
      body: formData,
    });
    expect(uploadRes.status).toBe(201);
    const mdAtt = await uploadRes.json<{ id: string; name: string; mimeType: string; size: number }>();
    expect(mdAtt).toMatchObject({
      name: "plan.md",
      mimeType: "text/markdown",
      size: 17,
    });

    const jsonRes = await postJson(`/api/tasks/${task.id}/attachments`, {
      name: "notes.txt",
      content: "hello",
    });
    expect(jsonRes.status).toBe(201);
    const txtAtt = await jsonRes.json<{ id: string; name: string; mimeType: string; size: number }>();
    expect(txtAtt).toMatchObject({
      name: "notes.txt",
      mimeType: "text/plain",
      size: 5,
    });

    const dlRes = await apiRequest(`/api/attachments/${mdAtt.id}`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(dlRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(dlRes.headers.get("cache-control")).toBe("private, no-store");
    expect(await dlRes.text()).toBe("# Plan\n\nShip it.\n");

    const listRes = await apiRequest(`/api/tasks/${task.id}/attachments`);
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual([mdAtt, txtAtt]);

    expect((await apiRequest(`/api/attachments/${mdAtt.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await apiRequest(`/api/attachments/${mdAtt.id}`)).status).toBe(404);
  });

  it("saves, overwrites and lists a task's checkpoints without touching its gates", async () => {
    const project = await (await postJson("/api/projects", { name: "Work" })).json<Project>();
    const task = await (await postJson("/api/tasks", { projectId: project.id, title: "Long job" })).json<Task>();
    const put = (path: string, body: unknown) =>
      apiRequest(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const body = (summary: string, status = "IN_PROGRESS") => ({
      status,
      stateSnapshot: {
        summary,
        modifiedArtifacts: [],
        decisionsMade: [],
        nextStepInstructions: "Continue",
      },
    });
    const path = `/api/tasks/${task.id}/checkpoints`;

    const first = await put(`${path}/0`, body("first"));
    expect(first.status).toBe(200);
    const saved = await first.json<{ id: string; stepIndex: number }>();
    expect(saved.stepIndex).toBe(0);

    const again = await (await put(`${path}/0`, body("second", "COMPLETED"))).json<{ id: string }>();
    expect(again.id).toBe(saved.id);
    await put(`${path}/3`, body("later"));
    expect(
      (await (await apiRequest(path)).json<{ stepIndex: number; status: string }[]>()).map((c) => [c.stepIndex, c.status]),
    ).toEqual([[0, "COMPLETED"], [3, "IN_PROGRESS"]]);

    // Strict input: unknown fields, a body that tries to set the task or step, bad step segments, unknown tasks
    expect((await put(`${path}/0`, { ...body("x"), taskId: task.id })).status).toBe(400);
    expect((await put(`${path}/0`, { ...body("x"), stepIndex: 1 })).status).toBe(400);
    expect((await put(`${path}/0`, body("x", "done"))).status).toBe(400);
    expect((await put(`${path}/0`, body("x".repeat(501)))).status).toBe(400);
    for (const step of ["-1", "1.5", "1e2", "abc"]) {
      expect((await put(`${path}/${step}`, body("x"))).status).toBe(400);
    }
    expect((await put("/api/tasks/01940000-0000-7000-8fff-ffffffffffff/checkpoints/0", body("x"))).status).toBe(404);

    // Progress notes never change the task
    const after = await (await apiRequest(`/api/tasks/${task.id}`)).json<Task>();
    expect(after).toEqual(task);
  });

  it("requires authentication for checkpoint routes", async () => {
    const id = "01940000-0000-7000-8fff-ffffffffffff";
    const get = await exports.default.fetch(new Request(`${BASE_URL}/api/tasks/${id}/checkpoints`));
    expect(get.status).toBe(401);
    const put = await exports.default.fetch(
      new Request(`${BASE_URL}/api/tasks/${id}/checkpoints/0`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
    );
    expect(put.status).toBe(401);
  });
});

describe("REST API & Incoming Receiver: Webhooks", () => {
  beforeEach(async () => {
    await env.DB.batch(STATEMENTS.map((sql) => env.DB.prepare(sql)));
  });

  async function postJson(path: string, body: unknown): Promise<Response> {
    return apiRequest(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("resolves existing Sentry tasks once and never creates tasks from lifecycle notifications", async () => {
    const project = await (await postJson("/api/projects", { name: "Resolution", key: "RES" })).json<Project>();
    const webhook = await (await postJson("/api/webhooks", {
      projectId: project.id, name: "Sentry", provider: "sentry",
    })).json<Webhook>();
    const issue = { id: "42", title: "An error", permalink: "https://sentry.io/issues/42/" };
    async function deliver(payload: unknown): Promise<Response> {
      return exports.default.fetch(new Request(`${BASE_URL}/webhooks/${webhook.token}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      }));
    }
    const created = await deliver({ action: "created", data: { issue } });
    expect(created.status).toBe(201);
    const task = await created.json<TaskWithCode>();
    expect(task.pendingApproval).toBe(true);
    const resolution = await deliver({ action: "resolved", data: { issue } });
    expect(resolution.status).toBe(200);
    expect(await resolution.json()).toEqual({ status: "resolved", completedTaskIds: [task.id], blockedTaskIds: [] });
    const completed = await (await apiRequest(`/api/tasks/${task.id}`)).json<Task>();
    expect(completed.status).toBe("done");
    expect(completed.pendingApproval).toBeUndefined();
    const comments = await (await apiRequest(`/api/tasks/${task.id}/comments`)).json<Comment[]>();
    expect(comments).toHaveLength(1);
    expect(comments[0]).toMatchObject({ author: "sentry", body: "Marked done because the linked issue was resolved in Sentry." });
    for (const action of ["resolved", "resolved", "assigned", "ignored", "deleted", "unknown"]) {
      expect((await deliver({ action, data: { issue } })).status).toBe(200);
    }
    expect((await deliver({ action: "resolved", data: { issue: { id: "999" } } })).status).toBe(200);
    expect(await (await apiRequest(`/api/tasks/${task.id}`)).json()).toEqual(completed);
    expect(await (await apiRequest(`/api/tasks/${task.id}/comments`)).json()).toEqual(comments);
    expect(await (await apiRequest(`/api/tasks?projectId=${project.id}`)).json<Task[]>()).toHaveLength(1);
    const hook = await (await apiRequest(`/api/webhooks/${webhook.id}`)).json<Webhook>();
    expect(hook.triggerCount).toBe(1);
    expect((await deliver({ action: null })).status).toBe(400);
    expect((await deliver(null)).status).toBe(400);
  });

  it("creates a webhook and saves tasks from incoming Sentry and mapped payloads via POST /webhooks/:token", async () => {
    const project = await (await postJson("/api/projects", { name: "Bitig", key: "BIT" })).json<Project>();

    const createRes = await postJson("/api/webhooks", {
      projectId: project.id,
      name: "Sentry Prod",
      provider: "sentry",
      defaultLabels: ["production"],
    });
    expect(createRes.status).toBe(201);
    const webhook = await createRes.json<Webhook>();
    expect(webhook.provider).toBe("sentry");
    expect(webhook.token).toMatch(/^whk_[0-9a-f]{32,64}$/);

    // Trigger incoming webhook without Basic Auth (uses secret token in URL)
    const hookRes = await exports.default.fetch(
      new Request(`${BASE_URL}/webhooks/${webhook.token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          data: {
            issue: {
              shortId: "SENTRY-99",
              title: "ReferenceError: window is not defined",
              culprit: "apps/worker/src/index.ts",
              level: "fatal",
              permalink: "https://sentry.io/issues/99/",
            },
          },
        }),
      }),
    );
    expect(hookRes.status).toBe(201);
    const createdTask = await hookRes.json<TaskWithCode>();
    expect(createdTask.code).toBe("BIT-1");
    expect(createdTask.title).toBe("[SENTRY-99] ReferenceError: window is not defined");
    expect(createdTask.priority).toBe("urgent");
    expect(createdTask.labels).toEqual(["production", "sentry", "fatal"]);
    expect(createdTask.pendingApproval).toBe(true);

    // Verify triggerCount and lastTriggeredAt updated
    const updatedHook = await (await apiRequest(`/api/webhooks/${webhook.id}`)).json<Webhook>();
    expect(updatedHook.triggerCount).toBe(1);
    expect(updatedHook.lastTriggeredAt).toBeDefined();

    // Disable webhook and verify 403
    await apiRequest(`/api/webhooks/${webhook.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: false }),
    });

    const disabledRes = await exports.default.fetch(
      new Request(`${BASE_URL}/webhooks/${webhook.token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Should be blocked" }),
      }),
    );
    expect(disabledRes.status).toBe(403);

    // Invalid token returns 404
    const notFoundRes = await exports.default.fetch(
      new Request(`${BASE_URL}/webhooks/whk_00000000000000000000000000000000`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Unknown token" }),
      }),
    );
    expect(notFoundRes.status).toBe(404);
  });
});
