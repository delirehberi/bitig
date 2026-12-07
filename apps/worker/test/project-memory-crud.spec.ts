import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { ProjectMemoryEntry } from "@bitig/core";
import { D1ProjectMemoryStore } from "@bitig/storage-d1";
import { createApp } from "../src/index";
import { TEST_AUTH_HEADER } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";

const BASE_URL = "https://bitig.test";
const app = createApp({});
const FAKE_VECTOR = Array.from({ length: 1024 }, () => 0.1);
const vectorUpserts: string[] = [];
const vectorDeletes: string[] = [];

const testEnv = {
  ...env,
  AI: {
    run: () => Promise.resolve({ data: [FAKE_VECTOR] }),
  },
  PROJECT_MEMORY_INDEX: {
    upsert: (vectors: readonly { id: string }[]) => {
      vectorUpserts.push(...vectors.map((v) => v.id));
      return Promise.resolve({ mutationId: "m1" });
    },
    deleteByIds: (ids: readonly string[]) => {
      vectorDeletes.push(...ids);
      return Promise.resolve({ mutationId: "m2" });
    },
    query: () => Promise.resolve({ count: 0, matches: [] }),
  },
} as unknown as Env;

function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("Authorization")) headers.set("Authorization", TEST_AUTH_HEADER);
  if (init.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  return Promise.resolve(app.request(`${BASE_URL}${path}`, { ...init, headers }, testEnv));
}

async function createProject(name: string, key: string): Promise<{ id: string; key: string }> {
  const res = await request("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name, description: "Test project", kind: "open_source", key }),
  });
  expect(res.status).toBe(201);
  return res.json<{ id: string; key: string }>();
}

describe("project memory CRUD routes (#BIT-234)", () => {
  beforeEach(async () => {
    vectorUpserts.length = 0;
    vectorDeletes.length = 0;
    await applyD1Migrations(env.DB);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM memory_anchors"),
      env.DB.prepare("DELETE FROM project_memory"),
      env.DB.prepare("DELETE FROM tasks"),
      env.DB.prepare("DELETE FROM projects"),
    ]);
  });

  it("creates, lists with filters/task codes, edits as authoritative, verifies, and deletes entries", async () => {
    const project = await createProject("Alpha", "ALP");
    const taskRes = await request("/api/tasks", {
      method: "POST",
      body: JSON.stringify({ projectId: project.id, title: "Seed task" }),
    });
    expect(taskRes.status).toBe(201);
    const task = await taskRes.json<{ id: string; number: number }>();

    // Human creation marks authoritative = true.
    const createRes = await request(`/api/projects/${project.id}/memory`, {
      method: "POST",
      body: JSON.stringify({
        kind: "convention",
        title: "Use design tokens",
        body: "Always reference CSS tokens instead of raw colors.",
        tags: ["ui", "tokens"],
        roleScope: "developer",
        sourceTaskId: task.id,
        sourceRoleId: "developer",
        sourceCommit: "9c359c4d5ac3",
        anchors: ["apps/web/src/styles/tokens.css"],
      }),
    });
    expect(createRes.status).toBe(201);
    const { entry: created } = await createRes.json<{ entry: ProjectMemoryEntry }>();
    expect(created.authoritative).toBe(true);
    expect(created.anchors).toEqual(["apps/web/src/styles/tokens.css"]);
    expect(vectorUpserts).toContain(created.id);

    // List returns entry + resolved task code.
    const listRes = await request(`/api/projects/${project.id}/memory`);
    expect(listRes.status).toBe(200);
    const listed = await listRes.json<{ entries: ProjectMemoryEntry[]; taskCodes: Record<string, string> }>();
    expect(listed.entries.map((item) => item.id)).toEqual([created.id]);
    expect(listed.taskCodes[task.id]).toBe(`ALP-${String(task.number)}`);

    // Keyword query fallback on GET /:id/memory?q=...
    const searchRes = await request(`/api/projects/${project.id}/memory?q=tokens`);
    expect(searchRes.status).toBe(200);
    const searched = await searchRes.json<{ entries: ProjectMemoryEntry[] }>();
    expect(searched.entries.map((item) => item.id)).toEqual([created.id]);

    // Agent cannot overwrite or delete an authoritative entry.
    const agentPatch = await request(`/api/projects/${project.id}/memory/${created.id}`, {
      method: "PATCH",
      headers: { "X-Bitig-Agent": "curator" },
      body: JSON.stringify({ body: "Agent overwrite" }),
    });
    expect(agentPatch.status).toBe(403);

    const agentDelete = await request(`/api/projects/${project.id}/memory/${created.id}`, {
      method: "DELETE",
      headers: { "X-Bitig-Agent": "curator" },
    });
    expect(agentDelete.status).toBe(403);

    // Human edit succeeds and preserves authoritative = true.
    const editRes = await request(`/api/projects/${project.id}/memory/${created.id}`, {
      method: "PATCH",
      body: JSON.stringify({ status: "needs_verify", body: "Strictly use Hallmark tokens." }),
    });
    expect(editRes.status).toBe(200);
    const { entry: edited } = await editRes.json<{ entry: ProjectMemoryEntry }>();
    expect(edited.authoritative).toBe(true);
    expect(edited.status).toBe("needs_verify");

    // Verify moves status back to active and sets verifiedAt.
    const verifyRes = await request(`/api/projects/${project.id}/memory/${created.id}/verify`, {
      method: "POST",
    });
    expect(verifyRes.status).toBe(200);
    const { entry: verified } = await verifyRes.json<{ entry: ProjectMemoryEntry }>();
    expect(verified.status).toBe("active");
    expect(verified.verifiedAt).not.toBeNull();

    // Human delete removes the entry.
    const deleteRes = await request(`/api/projects/${project.id}/memory/${created.id}`, {
      method: "DELETE",
    });
    expect(deleteRes.status).toBe(204);

    const afterDelete = await request(`/api/projects/${project.id}/memory`);
    expect((await afterDelete.json<{ entries: ProjectMemoryEntry[] }>()).entries).toEqual([]);
  });

  it("marks non-authoritative agent entries authoritative upon human edit and resolves contradictions", async () => {
    const project = await createProject("Beta", "BET");
    const store = new D1ProjectMemoryStore(env.DB);
    const curated = await store.create(project.id, {
      kind: "gotcha",
      title: "Use pnpm test",
      body: "Run tests with pnpm test.",
      tags: ["testing"],
      authoritative: false,
    });
    await store.flagContradiction(project.id, curated.id, {
      proposedTitle: "Use make check",
      proposedBody: "Run make check to lint, typecheck, build, and test.",
      proposedTags: ["testing", "ci"],
      proposedAnchors: ["Makefile"],
      reason: "Curator found newer workflow.",
      sourceTaskId: null,
      sourceRoleId: "developer",
      sourceCommit: "deadbeef",
      flaggedAt: "2026-12-07T00:00:00.000Z",
    });

    // Agent cannot resolve contradiction.
    const agentResolve = await request(`/api/projects/${project.id}/memory/${curated.id}/resolve-contradiction`, {
      method: "POST",
      headers: { "X-Bitig-Agent": "curator" },
      body: JSON.stringify({ action: "apply_proposed" }),
    });
    expect(agentResolve.status).toBe(403);

    // Human resolves contradiction via apply_proposed -> authoritative + verified.
    const resolveRes = await request(`/api/projects/${project.id}/memory/${curated.id}/resolve-contradiction`, {
      method: "POST",
      body: JSON.stringify({ action: "apply_proposed" }),
    });
    expect(resolveRes.status).toBe(200);
    const resolved = await resolveRes.json<{ entry: ProjectMemoryEntry; superseded: ProjectMemoryEntry | null }>();
    expect(resolved.superseded).toBeNull();
    expect(resolved.entry).toMatchObject({
      id: curated.id,
      title: "Use make check",
      body: "Run make check to lint, typecheck, build, and test.",
      tags: ["testing", "ci"],
      anchors: ["Makefile"],
      authoritative: true,
      contradiction: null,
      status: "active",
    });
    expect(resolved.entry.verifiedAt).not.toBeNull();
  });

  it("enforces project isolation across projects", async () => {
    const projectA = await createProject("ProjA", "PRA");
    const projectB = await createProject("ProjB", "PRB");
    const createRes = await request(`/api/projects/${projectA.id}/memory`, {
      method: "POST",
      body: JSON.stringify({ kind: "command", title: "Build", body: "make build" }),
    });
    const { entry } = await createRes.json<{ entry: ProjectMemoryEntry }>();

    const wrongProjectPatch = await request(`/api/projects/${projectB.id}/memory/${entry.id}`, {
      method: "PATCH",
      body: JSON.stringify({ title: "Hijack" }),
    });
    expect(wrongProjectPatch.status).toBe(404);
  });
});
