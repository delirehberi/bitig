import { env, exports } from "cloudflare:workers";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, ROLE_TEMPLATE_SEEDS } from "@bitig/core";
import { createApp } from "../src/index";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";

const BASE_URL = "https://bitig.test";
const ROUTING_PATH = `/api/orgs/${DEFAULT_ORGANISATION_ID}/role-routing`;
const AI_ROUTER_PATH = `/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`;
const ROUTER_BASE_URL = "https://router.example.test/v1";
const ROUTER_MODEL = "@cf/meta/llama";
const ROUTER_MODEL_ENDPOINT = `${ROUTER_BASE_URL}/${ROUTER_MODEL}`;
const PROJECT_KEY = "BIT";
const FRONTEND_LABEL = "frontend";
const JUNIOR_SLUG = "junior-web-developer";
const PM_SLUG = "project-manager";

interface TaskBody {
  readonly id: string;
  readonly roleId?: string;
}

interface CommentBody {
  readonly author: string;
  readonly body: string;
}

function templateIdFor(slug: string): string {
  const seed = ROLE_TEMPLATE_SEEDS.find((candidate) => candidate.slug === slug);
  if (!seed) throw new Error(`no seeded role ${slug}`);
  return seed.id;
}

/** What the fake AI router answers for the next model call. */
let routerReply: () => Response = () => Response.json({});

/** Stands in for the AI router only; any other outbound request fails the test loudly. */
function routerFetch(input: RequestInfo | URL): Promise<Response> {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== ROUTER_MODEL_ENDPOINT) {
    return Promise.reject(new Error(`unexpected outbound request in role routing tests: ${url}`));
  }
  return Promise.resolve(routerReply());
}

const app = createApp({ t3Fetch: routerFetch });

function request(path: string, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(
    app.request(
      `${BASE_URL}${path}`,
      { ...init, headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" } },
      env,
    ),
  );
}

async function ensureProject(): Promise<string> {
  const listed = await request("/api/projects");
  const projects = await listed.json<{ id: string; key: string }[]>();
  const existing = projects.find((project) => project.key === PROJECT_KEY);
  if (existing) return existing.id;
  const created = await request("/api/projects", {
    method: "POST",
    body: JSON.stringify({ name: "Bitig", key: PROJECT_KEY }),
  });
  expect(created.status).toBe(201);
  return (await created.json<{ id: string }>()).id;
}

async function createTask(projectId: string, extra: Record<string, unknown> = {}): Promise<TaskBody> {
  const response = await request("/api/tasks", {
    method: "POST",
    body: JSON.stringify({ projectId, title: "Fix the button", labels: [FRONTEND_LABEL], ...extra }),
  });
  expect(response.status).toBe(201);
  return response.json<TaskBody>();
}

async function commentsOf(taskId: string): Promise<CommentBody[]> {
  const response = await request(`/api/tasks/${taskId}/comments`);
  expect(response.status).toBe(200);
  return response.json<CommentBody[]>();
}

async function saveRouting(rules: unknown[], confidenceThreshold = 0.6): Promise<void> {
  const response = await request(ROUTING_PATH, {
    method: "PUT",
    body: JSON.stringify({ rules, confidenceThreshold }),
  });
  expect(response.status).toBe(200);
}

async function enableAiRouter(): Promise<void> {
  const response = await request(AI_ROUTER_PATH, {
    method: "PUT",
    body: JSON.stringify({
      baseUrl: ROUTER_BASE_URL,
      model: ROUTER_MODEL,
      apiStyle: "cloudflare-run",
      enabled: true,
      apiToken: "test-router-token",
    }),
  });
  expect(response.status).toBe(200);
}

/** Routing decisions are logged under this author; any other comment on the task is not a decision. */
function decisionsOf(comments: CommentBody[]): CommentBody[] {
  return comments.filter((comment) => comment.author === "role-router");
}

function modelAnswer(role: string, confidence: number, reason: string): Response {
  return Response.json({ result: { response: { role, confidence, reason } } });
}

describe("role routing for new tasks (BIT-236)", () => {
  let projectId: string;

  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch(
      ["DELETE FROM org_role_routing", "DELETE FROM org_ai_router_settings"].map((sql) => env.DB.prepare(sql)),
    );
    routerReply = () => Response.json({});
    projectId = await ensureProject();
  });

  describe("organisations that never saved routing settings", () => {
    it("creates the task with no role and logs no routing comment", async () => {
      const task = await createTask(projectId);

      expect(task.roleId).toBeUndefined();
      expect(decisionsOf(await commentsOf(task.id))).toEqual([]);
    });
  });

  describe("organisations that saved routing settings", () => {
    it("routes by rule and logs the matched rule", async () => {
      await saveRouting([{ label: "Frontend", roleSlug: JUNIOR_SLUG }]);

      const task = await createTask(projectId);

      expect(task.roleId).toBe(templateIdFor(JUNIOR_SLUG));
      const [decision] = decisionsOf(await commentsOf(task.id));
      expect(decision?.body).toContain("by rule");
      expect(decision?.body).toContain('label "Frontend"');
    });

    it("keeps an explicit role and logs no decision", async () => {
      await saveRouting([{ label: FRONTEND_LABEL, roleSlug: JUNIOR_SLUG }]);

      const task = await createTask(projectId, { roleId: templateIdFor(PM_SLUG) });

      expect(task.roleId).toBe(templateIdFor(PM_SLUG));
      expect(decisionsOf(await commentsOf(task.id))).toEqual([]);
    });

    it("assigns the model's role when no rule matches and its confidence reaches the threshold", async () => {
      await saveRouting([], 0.6);
      await enableAiRouter();
      routerReply = () => modelAnswer(JUNIOR_SLUG, 0.9, "A small UI fix.");

      const task = await createTask(projectId);

      expect(task.roleId).toBe(templateIdFor(JUNIOR_SLUG));
      const [decision] = decisionsOf(await commentsOf(task.id));
      expect(decision?.body).toContain("by model (confidence 0.90)");
      expect(decision?.body).toContain("A small UI fix.");
    });

    it("assigns the project manager when the model's confidence is below the threshold", async () => {
      await saveRouting([], 0.6);
      await enableAiRouter();
      routerReply = () => modelAnswer(JUNIOR_SLUG, 0.3, "Unsure.");

      const task = await createTask(projectId);

      expect(task.roleId).toBe(templateIdFor(PM_SLUG));
      const [decision] = decisionsOf(await commentsOf(task.id));
      expect(decision?.body).toContain("below the threshold 0.60");
    });

    it("assigns the project manager when the AI router fails, and logs the status", async () => {
      await saveRouting([], 0.6);
      await enableAiRouter();
      routerReply = () => new Response("upstream down", { status: 500 });

      const task = await createTask(projectId);

      expect(task.roleId).toBe(templateIdFor(PM_SLUG));
      const [decision] = decisionsOf(await commentsOf(task.id));
      expect(decision?.body).toContain("did not answer (http 500)");
    });

    it("assigns the project manager when no rule matches and no AI router is configured", async () => {
      await saveRouting([], 0.6);

      const task = await createTask(projectId);

      expect(task.roleId).toBe(templateIdFor(PM_SLUG));
      const [decision] = decisionsOf(await commentsOf(task.id));
      expect(decision?.body).toContain("router disabled or not configured");
    });
  });

  describe("MCP add_task", () => {
    async function mcpClient(): Promise<Client> {
      const client = new Client({ name: "role-routing-test", version: "1.0.0" }, { capabilities: {} });
      const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`), {
        requestInit: { headers: { Authorization: TEST_MCP_AUTH_HEADER } },
        fetch: (input: string | URL | Request, init?: RequestInit) => exports.default.fetch(new Request(input, init)),
      });
      // The SDK types `sessionId` as `string | undefined`, which exactOptionalPropertyTypes rejects against `Transport`.
      await client.connect(transport as Transport);
      return client;
    }

    it("routes a task created over MCP and logs the decision", async () => {
      await saveRouting([{ label: FRONTEND_LABEL, roleSlug: JUNIOR_SLUG }]);
      const client = await mcpClient();
      try {
        const result = await client.callTool({
          name: "add_task",
          arguments: { projectId: PROJECT_KEY, title: "Fix the button", labels: [FRONTEND_LABEL] },
        });
        expect(result.isError).toBeFalsy();
        const created = JSON.parse((result.content as { text: string }[])[0]?.text ?? "{}") as TaskBody;

        const stored = await request(`/api/tasks/${created.id}`);
        expect((await stored.json<TaskBody>()).roleId).toBe(templateIdFor(JUNIOR_SLUG));
        expect(decisionsOf(await commentsOf(created.id))).toHaveLength(1);
      } finally {
        await client.close();
      }
    });
  });
});
