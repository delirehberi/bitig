import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Comment, Project, Task, TaskWithCode, Webhook } from "@bitig/core";
import { resetD1Schema } from "./helpers/d1-migrations";
import { BASE_URL, apiRequest } from "./helpers/rest-api";

describe("REST API: Comments", () => {
  beforeEach(async () => {
    await resetD1Schema(env.DB);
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
    expect((await postJson("/api/tasks/01940000-0000-7000-8fff-ffffffffffff/comments", { body: "x" })).status).toBe(
      404,
    );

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
      (await (await apiRequest(path)).json<{ stepIndex: number; status: string }[]>()).map((c) => [
        c.stepIndex,
        c.status,
      ]),
    ).toEqual([
      [0, "COMPLETED"],
      [3, "IN_PROGRESS"],
    ]);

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
    await resetD1Schema(env.DB);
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
    const webhook = await (
      await postJson("/api/webhooks", {
        projectId: project.id,
        name: "Sentry",
        provider: "sentry",
      })
    ).json<Webhook>();
    const issue = { id: "42", title: "An error", permalink: "https://sentry.io/issues/42/" };
    async function deliver(payload: unknown): Promise<Response> {
      return exports.default.fetch(
        new Request(`${BASE_URL}/webhooks/${webhook.token}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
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
    expect(comments[0]).toMatchObject({
      author: "sentry",
      body: "Marked done because the linked issue was resolved in Sentry.",
    });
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
