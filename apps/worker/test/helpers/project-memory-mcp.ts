import { env } from "cloudflare:workers";
import { vi } from "vitest";
import { DEFAULT_ORGANISATION_ID, ROLE_TEMPLATE_SEEDS, defaultIdGenerator } from "@bitig/core";
import { D1ProjectMemoryStore, D1Storage, T3D1Store } from "@bitig/storage-d1";
import { mintMcpRunToken } from "../../src/mcp-run-token";
import { createApp } from "../../src/index";
import {
  PROJECT_MEMORY_EMBEDDING_DIMENSIONS,
  type ProjectMemoryVectorBindings,
} from "../../src/project-memory/vector-index";
import { TEST_T3_ENCRYPTION_KEY } from "../constants";

const DUMMY_VECTOR = Array.from({ length: PROJECT_MEMORY_EMBEDDING_DIMENSIONS }, () => 0.5);

function requireRoleSeed(slug: string) {
  const seed = ROLE_TEMPLATE_SEEDS.find((role) => role.slug === slug);
  if (!seed) throw new Error(`Expected seeded role "${slug}" to be present`);
  return seed;
}

export const devSeed = requireRoleSeed("junior-web-developer");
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

export function parseMcpToolResult(responseText: string): { readonly isError: boolean; readonly data: unknown } {
  const dataLine = responseText.split(/\r?\n/).find((line) => line.startsWith("data: "));
  const payload = JSON.parse(dataLine ? dataLine.slice("data: ".length) : responseText) as {
    result: { isError?: boolean; content: { text: string }[] };
  };
  const text = payload.result.content[0]?.text ?? "";
  return {
    isError: payload.result.isError === true,
    data: payload.result.isError ? text : (JSON.parse(text) as unknown),
  };
}

export async function callMcpTool(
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

const storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID });
const t3Store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
export const memoryStore = new D1ProjectMemoryStore(env.DB);

async function seedEntries(ids: { projectA: string; projectB: string; devTask: string }) {
  const cmdEntry = await memoryStore.create(ids.projectA, {
    kind: "command",
    title: "Local worker migrations",
    body: "Run make migrate-local to apply pending D1 SQL migrations.",
    tags: ["d1", "migrations"],
    roleScope: "all",
    sourceTaskId: ids.devTask,
    sourceRoleId: devSeed.id,
    sourceCommit: "9c359c4",
    anchors: ["Makefile", "packages/storage-d1/migrations"],
  });
  const devGotcha = await memoryStore.create(ids.projectA, {
    kind: "gotcha",
    title: "Vitest offline bindings",
    body: "Worker tests disable remote bindings so Vectorize fakes are injected.",
    tags: ["vitest", "d1"],
    roleScope: devSeed.slug,
    anchors: ["apps/worker/vitest.config.ts"],
  });
  await memoryStore.update(ids.projectA, devGotcha.id, { status: "needs_verify" });

  const opsEntry = await memoryStore.create(ids.projectA, {
    kind: "command",
    title: "Production Wrangler secrets",
    body: "Run make migrate-local only locally; use wrangler secret put in production.",
    tags: ["d1", "secrets"],
    roleScope: opsSeed.slug,
    anchors: ["apps/worker/wrangler.jsonc"],
  });
  const projectBEntry = await memoryStore.create(ids.projectB, {
    kind: "command",
    title: "Beta migrations",
    body: "Run make migrate-local in Beta.",
    tags: ["d1", "migrations"],
    roleScope: "all",
  });

  return { cmdEntry, devGotcha, opsEntry, projectBEntry };
}

/** Two projects, a role-bound developer run with its token, and entries inside and outside its scope. */
export async function seedMemoryFixture() {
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

  const entries = await seedEntries({ projectA: projectA.id, projectB: projectB.id, devTask: devTask.id });
  const { cmdEntry, devGotcha, opsEntry } = entries;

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
    ...entries,
  };
}
