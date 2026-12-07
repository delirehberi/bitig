import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Project, Task } from "@bitig/core";
import { resetD1Schema } from "./helpers/d1-migrations";
import { apiRequest } from "./helpers/rest-api";

describe("REST API: Tasks", () => {
  beforeEach(async () => {
    await resetD1Schema(env.DB);
  });

  it.each(["todo", "in_progress", "done", "archived"] as const)(
    "returns %s to Backlog through the REST API",
    async (status) => {
      async function send(path: string, method: string, body: unknown): Promise<Response> {
        return apiRequest(path, {
          method,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
      }
      const project = await (await send("/api/projects", "POST", { name: "Backlog project" })).json<Project>();
      const blocker = await (
        await send("/api/tasks", "POST", { projectId: project.id, title: "Unfinished dependency" })
      ).json<Task>();
      const task = await (
        await send("/api/tasks", "POST", { projectId: project.id, title: "Return task", status })
      ).json<Task>();
      const response = await send(`/api/tasks/${task.id}`, "PATCH", {
        pendingApproval: true,
        status: "done",
        dependsOn: [blocker.id],
        order: 2,
      });
      expect(response.status).toBe(200);
      const updated = await response.json<Task>();
      expect(updated).toMatchObject({ status: "todo", pendingApproval: true, order: 2, dependsOn: [blocker.id] });
      expect(updated).not.toHaveProperty("startedAt");
      expect(updated).not.toHaveProperty("completedAt");
      expect(await (await apiRequest(`/api/tasks/${task.id}`)).json<Task>()).toEqual(updated);
    },
  );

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
    const second = await post<Task>("/api/tasks", {
      projectId: project.id,
      title: "Signup",
      description: "After #BIT-1",
    });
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
