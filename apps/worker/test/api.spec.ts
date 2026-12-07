import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@bitig/core";
import { resetD1Schema } from "./helpers/d1-migrations";
import { BASE_URL, apiRequest } from "./helpers/rest-api";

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
    await resetD1Schema(env.DB);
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
