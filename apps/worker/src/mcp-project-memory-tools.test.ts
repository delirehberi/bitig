import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_ORGANISATION_ID,
  ROLE_TEMPLATE_SEEDS,
  defaultIdGenerator,
  type ProjectMemoryEntry,
  type ProjectMemorySearchResponse,
} from "@bitig/core";
import { D1ProjectMemoryStore, D1Storage, T3D1Store } from "@bitig/storage-d1";
import { applyD1Migrations } from "../test/helpers/d1-migrations";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "../test/constants";
import { createApp } from "./index";
import { mintMcpRunToken } from "./mcp-run-token";
import {
  PROJECT_MEMORY_EMBEDDING_DIMENSIONS,
  type ProjectMemoryVectorBindings,
} from "./project-memory/vector-index";

const DUMMY_VECTOR = Array.from({ length: PROJECT_MEMORY_EMBEDDING_DIMENSIONS }, () => 0.5);

function requireRoleSeed(slug: string) {
  const seed = ROLE_TEMPLATE_SEEDS.find((role) => role.slug === slug);
  if (!seed) throw new Error(`Expected seeded role "${slug}" to be present`);
  return seed;
}

const devSeed = requireRoleSeed("junior-web-developer");
const opsSeed = requireRoleSeed("devops-engineer");

function createFakeVectors(
  matchesByNamespaceAndQuery: Record<string, readonly string[]>,
): Pick<ProjectMemoryVectorBindings, "ai" | "index"> {
  let lastQuery = "";
  const run = vi.fn((_model: string, input: { text: string[] }) => {
    lastQuery = input.text[0] ?? "";
    return Promise.resolve({ data: [DUMMY_VECTOR] });
  });
  const query = vi.fn((_vector: number[], options?: VectorizeQueryOptions) => {
    const key = `${options?.namespace ?? ""}::${lastQuery}`;
    const ids = matchesByNamespaceAndQuery[key] ?? [];
    return Promise.resolve({
      count: ids.length,
      matches: ids.map((id, index) => ({ id, score: 1 - index * 0.05 })),
    });
  });
  const upsert = vi.fn(() => Promise.resolve(undefined));
  return {
    ai: { run },
    index: { query, upsert },
  } as unknown as Pick<ProjectMemoryVectorBindings, "ai" | "index">;
}

function parseMcpToolResult(responseText: string): { readonly isError: boolean; readonly data: unknown } {
  const dataLine = responseText
    .split(/\r?\n/)
    .find((line) => line.startsWith("data: "));
  const payload = JSON.parse(dataLine ? dataLine.slice("data: ".length) : responseText) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  const text = payload.result.content[0]?.text ?? "";
  return {
    isError: payload.result.isError === true,
    data: payload.result.isError ? text : (JSON.parse(text) as unknown),
  };
}

async function callMcpTool(
  app: ReturnType<typeof createApp>,
  name: string,
  args: Record<string, unknown>,
  authorization: string,
): Promise<{ readonly status: number; readonly raw: string }> {
  const response = await app.request(
    "https://bitig.test/mcp",
    {
      method: "POST",
      headers: {
        Authorization: authorization,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    },
    env,
  );
  return { status: response.status, raw: await response.text() };
}

describe("memory_search and memory_get MCP tools and REST endpoints (#BIT-233)", () => {
  const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });
  const t3Store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const memoryStore = new D1ProjectMemoryStore(env.DB);

  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch([
      env.DB.prepare("DELETE FROM projects"),
      env.DB.prepare("DELETE FROM org_roles"),
    ]);
  });

  async function seedFixture() {
    const projectA = await storage.createProject({ name: "Bitig Core", key: "CORE" });
    const projectB = await storage.createProject({ name: "Other App", key: "OTH" });

    const devTask = await storage.saveTask({
      projectId: projectA.id,
      title: "Fix worker tests",
      roleId: devSeed.id,
    });
    const otherProjectTask = await storage.saveTask({
      projectId: projectB.id,
      title: "Other project task",
    });

    const devRun = await t3Store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: devTask.id,
      t3ProjectId: "t3-proj-a",
      threadId: "thread-dev",
      state: "working",
      roleId: devSeed.id,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });
    const devRunToken = await mintMcpRunToken(
      { runId: devRun.id, orgId: DEFAULT_ORGANISATION_ID },
      TEST_T3_ENCRYPTION_KEY,
    );

    const cmdEntry = await memoryStore.create(projectA.id, {
      kind: "command",
      title: "Local worker migrations",
      body: "Run make migrate-local to apply pending D1 SQL migrations.",
      tags: ["d1", "migrations"],
      roleScope: "all",
      sourceTaskId: devTask.id,
      sourceRoleId: devSeed.id,
      sourceCommit: "9c359c4",
      anchors: ["Makefile", "packages/storage-d1/migrations"],
    });
    const devGotcha = await memoryStore.create(projectA.id, {
      kind: "gotcha",
      title: "Vitest offline bindings",
      body: "Worker tests disable remote bindings so Vectorize fakes are injected.",
      tags: ["vitest", "d1"],
      roleScope: devSeed.slug,
      anchors: ["apps/worker/vitest.config.ts"],
    });
    await memoryStore.update(projectA.id, devGotcha.id, { status: "needs_verify" });

    const opsEntry = await memoryStore.create(projectA.id, {
      kind: "command",
      title: "Production Wrangler secrets",
      body: "Run make migrate-local only locally; use wrangler secret put in production.",
      tags: ["d1", "secrets"],
      roleScope: opsSeed.slug,
      anchors: ["apps/worker/wrangler.jsonc"],
    });
    const projectBEntry = await memoryStore.create(projectB.id, {
      kind: "command",
      title: "Beta migrations",
      body: "Run make migrate-local in Beta.",
      tags: ["d1", "migrations"],
      roleScope: "all",
    });

    const vectors = createFakeVectors({
      [`${projectA.id}::how do I update local database tables?`]: [cmdEntry.id, devGotcha.id, opsEntry.id],
      [`${projectA.id}::make migrate-local`]: [cmdEntry.id, opsEntry.id],
    });
    const app = createApp({ projectMemoryVectors: vectors });

    return {
      app,
      projectA,
      projectB,
      devTask,
      otherProjectTask,
      devRun,
      devRunAuth: `Bearer ${devRunToken}`,
      cmdEntry,
      devGotcha,
      opsEntry,
      projectBEntry,
    };
  }

  it("lets a role-bound agent find entries by exact command and paraphrased meaning while enforcing project and role isolation", async () => {
    const fx = await seedFixture();

    // 1. Exact command name (keyword + vector): finds cmdEntry, hides opsEntry (wrong role) and projectBEntry (wrong project).
    const keywordRes = await callMcpTool(
      fx.app,
      "memory_search",
      { query: "make migrate-local" },
      fx.devRunAuth,
    );
    expect(keywordRes.status).toBe(200);
    const keywordParsed = parseMcpToolResult(keywordRes.raw);
    expect(keywordParsed.isError).toBe(false);
    const keywordData = keywordParsed.data as { entries: { id: string; status: string; snippet: string }[] };
    expect(keywordData.entries.map((entry) => entry.id)).toEqual([fx.cmdEntry.id]);

    // 2. Paraphrased question (semantic): finds cmdEntry and devGotcha (showing needs_verify), excludes opsEntry.
    const semanticRes = await callMcpTool(
      fx.app,
      "memory_search",
      { query: "how do I update local database tables?" },
      fx.devRunAuth,
    );
    const semanticParsed = parseMcpToolResult(semanticRes.raw);
    expect(semanticParsed.isError).toBe(false);
    const semanticData = semanticParsed.data as { entries: { id: string; status: string }[] };
    expect(semanticData.entries.map((entry) => [entry.id, entry.status])).toEqual([
      [fx.cmdEntry.id, "active"],
      [fx.devGotcha.id, "needs_verify"],
    ]);

    // 3. memory_get returns full entry with anchors and source, and blocks foreign project / foreign role entries.
    const getRes = await callMcpTool(fx.app, "memory_get", { id: fx.cmdEntry.id }, fx.devRunAuth);
    const getParsed = parseMcpToolResult(getRes.raw);
    expect(getParsed.isError).toBe(false);
    expect(getParsed.data as ProjectMemoryEntry).toMatchObject({
      id: fx.cmdEntry.id,
      projectId: fx.projectA.id,
      anchors: ["Makefile", "packages/storage-d1/migrations"],
      sourceTaskId: fx.devTask.id,
      sourceRoleId: devSeed.id,
      sourceCommit: "9c359c4",
    });

    const opsGet = await callMcpTool(fx.app, "memory_get", { id: fx.opsEntry.id }, fx.devRunAuth);
    expect(parseMcpToolResult(opsGet.raw).isError).toBe(true);

    const foreignGet = await callMcpTool(fx.app, "memory_get", { id: fx.projectBEntry.id }, fx.devRunAuth);
    expect(parseMcpToolResult(foreignGet.raw).isError).toBe(true);

    // 4. Attempting to pass a taskId from another project on a run-bound token is rejected.
    const crossProject = await callMcpTool(
      fx.app,
      "memory_search",
      { query: "make migrate-local", taskId: fx.otherProjectTask.id },
      fx.devRunAuth,
    );
    expect(parseMcpToolResult(crossProject.raw).isError).toBe(true);
  });

  it("supports regular MCP tokens with taskId context and rejects calls without run or task context", async () => {
    const fx = await seedFixture();

    const missingContext = await callMcpTool(
      fx.app,
      "memory_search",
      { query: "make migrate-local" },
      TEST_MCP_AUTH_HEADER,
    );
    expect(parseMcpToolResult(missingContext.raw).isError).toBe(true);

    // Using ticket code CORE-1 resolves projectA and devSeed roleScope.
    const withTaskCode = await callMcpTool(
      fx.app,
      "memory_search",
      { query: "how do I update local database tables?", taskId: "CORE-1", paths: ["apps/worker"] },
      TEST_MCP_AUTH_HEADER,
    );
    const parsed = parseMcpToolResult(withTaskCode.raw);
    expect(parsed.isError).toBe(false);
    const parsedData = parsed.data as { entries: { id: string; status: string }[] };
    expect(parsedData.entries.map((entry) => [entry.id, entry.status])).toEqual([
      [fx.devGotcha.id, "needs_verify"],
    ]);
  });

  it("allows memory_search/memory_get even when an org customizes a role allowlist, while still blocking inactive runs", async () => {
    const fx = await seedFixture();

    // Customize junior-web-developer to only allow get_task; memory_search must remain allowed per BIT-228.
    const patchRes = await fx.app.request(
      `https://bitig.test/api/orgs/${DEFAULT_ORGANISATION_ID}/roles/${devSeed.slug}`,
      {
        method: "PATCH",
        headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
        body: JSON.stringify({ toolAllowlist: ["get_task"] }),
      },
      env,
    );
    expect(patchRes.status).toBe(200);

    const allowed = await callMcpTool(fx.app, "memory_search", { query: "make migrate-local" }, fx.devRunAuth);
    expect(parseMcpToolResult(allowed.raw).isError).toBe(false);

    // Finishing the run revokes access.
    await env.DB.prepare("UPDATE agent_runs SET state = 'finished' WHERE id = ?").bind(fx.devRun.id).run();
    const revoked = await callMcpTool(fx.app, "memory_search", { query: "make migrate-local" }, fx.devRunAuth);
    expect(revoked.status).toBe(401);
  });

  it("exposes matching REST search and get endpoints for the web UI with project isolation and validation", async () => {
    const fx = await seedFixture();

    const searchRes = await fx.app.request(
      `https://bitig.test/api/projects/${fx.projectA.id}/memory/search?q=${encodeURIComponent("how do I update local database tables?")}&tags=d1&roleScope=${devSeed.slug}`,
      { headers: { Authorization: TEST_AUTH_HEADER } },
      env,
    );
    expect(searchRes.status).toBe(200);
    const searchBody = await searchRes.json<ProjectMemorySearchResponse>();
    expect(searchBody.entries.map((entry) => [entry.id, entry.status])).toEqual([
      [fx.cmdEntry.id, "active"],
      [fx.devGotcha.id, "needs_verify"],
    ]);
    // REST search returns full entry metadata for UI cards.
    expect(searchBody.entries[0]?.anchors).toEqual(["Makefile", "packages/storage-d1/migrations"]);

    // Without roleScope param, web UI sees all role scopes in the project (including opsEntry), never projectB.
    const unfilteredRes = await fx.app.request(
      `https://bitig.test/api/projects/${fx.projectA.id}/memory/search?q=${encodeURIComponent("make migrate-local")}`,
      { headers: { Authorization: TEST_AUTH_HEADER } },
      env,
    );
    expect(unfilteredRes.status).toBe(200);
    const unfilteredBody = await unfilteredRes.json<ProjectMemorySearchResponse>();
    expect(unfilteredBody.entries.map((entry) => entry.id)).toEqual(
      expect.arrayContaining([fx.cmdEntry.id, fx.opsEntry.id]),
    );
    expect(unfilteredBody.entries.some((entry) => entry.id === fx.projectBEntry.id)).toBe(false);

    // GET /api/projects/:id/memory/:entryId returns full entry and enforces project scoping.
    const getRes = await fx.app.request(
      `https://bitig.test/api/projects/${fx.projectA.id}/memory/${fx.cmdEntry.id}`,
      { headers: { Authorization: TEST_AUTH_HEADER } },
      env,
    );
    expect(getRes.status).toBe(200);
    expect(await getRes.json<ProjectMemoryEntry>()).toMatchObject({
      id: fx.cmdEntry.id,
      sourceTaskId: fx.devTask.id,
      sourceCommit: "9c359c4",
      anchors: ["Makefile", "packages/storage-d1/migrations"],
    });

    const crossProjectGet = await fx.app.request(
      `https://bitig.test/api/projects/${fx.projectA.id}/memory/${fx.projectBEntry.id}`,
      { headers: { Authorization: TEST_AUTH_HEADER } },
      env,
    );
    expect(crossProjectGet.status).toBe(404);

    // Blank query or invalid limit fails with 400 validation_error.
    const badQuery = await fx.app.request(
      `https://bitig.test/api/projects/${fx.projectA.id}/memory/search?q=%20%20`,
      { headers: { Authorization: TEST_AUTH_HEADER } },
      env,
    );
    expect(badQuery.status).toBe(400);

    const badLimit = await fx.app.request(
      `https://bitig.test/api/projects/${fx.projectA.id}/memory/search?q=test&limit=abc`,
      { headers: { Authorization: TEST_AUTH_HEADER } },
      env,
    );
    expect(badLimit.status).toBe(400);
  });

  it("flags the entries anchored to files a git metadata report changed, and search shows the flag (#BIT-240)", async () => {
    const fx = await seedFixture();

    const reported = await callMcpTool(
      fx.app,
      "report_t3_git_metadata",
      { taskId: fx.devTask.id, threadId: fx.devRun.threadId, metadata: { changedPaths: ["Makefile"] } },
      TEST_MCP_AUTH_HEADER,
    );
    expect(parseMcpToolResult(reported.raw).isError).toBe(false);

    expect((await memoryStore.get(fx.projectA.id, fx.cmdEntry.id))?.status).toBe("needs_verify");
    expect((await memoryStore.get(fx.projectA.id, fx.opsEntry.id))?.status).toBe("active");
    const search = await callMcpTool(fx.app, "memory_search", { query: "make migrate-local" }, fx.devRunAuth);
    const { entries } = parseMcpToolResult(search.raw).data as ProjectMemorySearchResponse;
    expect(entries.find((entry) => entry.id === fx.cmdEntry.id)?.status).toBe("needs_verify");
  });

  it("lets a role-bound agent confirm a needs_verify entry it can read, clearing the flag, and refuses entries outside its role (#BIT-240)", async () => {
    const fx = await seedFixture();

    const confirmed = parseMcpToolResult(
      (await callMcpTool(fx.app, "memory_verify", { id: fx.devGotcha.id }, fx.devRunAuth)).raw,
    );
    expect(confirmed.isError).toBe(false);
    expect(confirmed.data).toMatchObject({ id: fx.devGotcha.id, status: "active" });
    expect((confirmed.data as { verifiedAt: string | null }).verifiedAt).not.toBeNull();

    const outsideRole = parseMcpToolResult(
      (await callMcpTool(fx.app, "memory_verify", { id: fx.opsEntry.id }, fx.devRunAuth)).raw,
    );
    expect(outsideRole.isError).toBe(true);
  });

  it("lets only a human editor pin, read and unpin the project brief (#BIT-239)", async () => {
    const fx = await seedFixture();
    const briefUrl = `https://bitig.test/api/projects/${fx.projectA.id}/brief`;
    const jsonHeaders = { "Content-Type": "application/json" };

    const initial = await fx.app.request(briefUrl, { headers: { Authorization: TEST_AUTH_HEADER } }, env);
    expect(await initial.json()).toEqual({ brief: null });

    const agentEdit = await fx.app.request(
      briefUrl,
      {
        method: "PUT",
        headers: { Authorization: TEST_AUTH_HEADER, "X-Bitig-Agent": "1", ...jsonHeaders },
        body: JSON.stringify({ body: "Agent text." }),
      },
      env,
    );
    expect(agentEdit.status).toBe(403);

    const humanEdit = await fx.app.request(
      briefUrl,
      { method: "PUT", headers: { Authorization: TEST_AUTH_HEADER, ...jsonHeaders }, body: JSON.stringify({ body: "  Person's brief.  " }) },
      env,
    );
    expect(humanEdit.status).toBe(200);
    const pinned = await fx.app.request(briefUrl, { headers: { Authorization: TEST_AUTH_HEADER } }, env);
    expect(await pinned.json()).toMatchObject({ brief: { body: "Person's brief.", pinned: true, stale: false } });

    const unpin = await fx.app.request(briefUrl, { method: "DELETE", headers: { Authorization: TEST_AUTH_HEADER } }, env);
    expect(unpin.status).toBe(204);
    const afterUnpin = await fx.app.request(briefUrl, { headers: { Authorization: TEST_AUTH_HEADER } }, env);
    expect(await afterUnpin.json()).toEqual({ brief: null });
  });
});
