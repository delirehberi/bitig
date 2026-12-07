import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type Project, type Task } from "@bitig/core";
import { D1WorkQueueStore, T3D1Store } from "@bitig/storage-d1";
import { createApp } from "../src/index";
import { encryptT3Token } from "../src/t3/crypto";
import { TEST_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "./constants";
import { resetD1Schema } from "./helpers/d1-migrations";

const BASE_URL = "https://bitig.test";

/** Same schema the other worker specs set up, plus the work queue tables (migration 0030). */
const ROUTER_BASE_URL = "https://router.example.test/accounts/acc/ai/run";
const ROUTER_MODEL = "@cf/test/router-model";
const ROUTER_TOKEN = "work-queue-router-token";
const PARSE_PROMPT_MARKER = "work queue items";
const OTHER_ORG_ID = "01a10000-0000-7000-8000-000000000099";
const CHEAP_SELECTION = { providerInstanceId: "prov-a", model: "model-cheap" };
const STANDARD_SELECTION = { providerInstanceId: "prov-a", model: "model-standard" };
const STRONG_SELECTION = { providerInstanceId: "prov-a", model: "model-strong" };

interface RouterMock {
  profile: () => Response;
  parse: () => Response;
  profileCalls: number;
  parseCalls: number;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function profileAnswer(overrides: Record<string, unknown> = {}): Response {
  return jsonResponse({
    success: true,
    result: {
      response: {
        level: "standard",
        effort: "high",
        touches: ["packages/core/src/**"],
        parallelSafe: true,
        reason: "Scoped change in core.",
        confidence: 0.9,
        ...overrides,
      },
    },
  });
}

/** Stands in for the organisation's AI router: one endpoint serves both the parse and the profile calls. */
function createRouterFetch(mock: RouterMock): typeof fetch {
  return (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (!url.startsWith(ROUTER_BASE_URL)) {
      return Promise.resolve(new Response("Not Found", { status: 404 }));
    }
    const body = typeof init?.body === "string" ? init.body : "";
    if (body.includes(PARSE_PROMPT_MARKER)) {
      mock.parseCalls += 1;
      return Promise.resolve(mock.parse());
    }
    mock.profileCalls += 1;
    return Promise.resolve(mock.profile());
  };
}

interface PlanRow {
  code: string;
  classification: string;
  queueable: boolean;
  taskId?: string;
  related?: string[];
  run?: {
    level: string | null;
    model: string | null;
    effort: string | null;
    source: string;
    note?: string;
  };
}

interface PlanBody {
  parse: {
    items: { code: string }[];
    unknownKeys: { key: string; suggestions: string[] }[];
    warnings: string[];
    fallback: string;
  };
  rows: PlanRow[];
  lanes: { projectKey: string; needsQueueUmbrella: boolean; codes: string[]; waves: { number: number; codes: string[] }[] }[];
  routing: { enabled: boolean; attempted: number; failed: number };
}

interface QueueBody {
  id: string;
  state: string;
  prompt: string;
  createdBy: string;
  entries: {
    id: string;
    taskId: string;
    taskCode?: string;
    position: number;
    lane: string;
    state: string;
    umbrellaTaskId: string | null;
    resolvedSelection: { providerInstanceId: string; model: string } | null;
  }[];
}

interface ConfirmBody {
  queue: QueueBody;
  umbrellas: { projectId: string; taskId: string; code?: string; title: string; children: string[] }[];
  approved: string[];
  plan: PlanBody;
}

describe("Work queue REST routes (BIT-202)", () => {
  let app: ReturnType<typeof createApp>;
  let router: RouterMock;
  let store: T3D1Store;

  beforeEach(async () => {
    await resetD1Schema(env.DB);
    router = {
      profile: () => profileAnswer(),
      parse: () => jsonResponse({ success: true, result: { response: JSON.stringify({ codes: [], ranges: [] }) } }),
      profileCalls: 0,
      parseCalls: 0,
    };
    app = createApp({ t3Fetch: createRouterFetch(router) });
    store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  });

  function request(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) headers.set("Authorization", TEST_AUTH_HEADER);
    return Promise.resolve(app.request(`${BASE_URL}${path}`, { ...init, headers }, env));
  }

  function post(path: string, body?: unknown): Promise<Response> {
    return request(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }

  async function createProject(name: string, key: string, options: { connected?: boolean } = {}): Promise<Project> {
    const response = await post("/api/projects", { name, key });
    expect(response.status).toBe(201);
    const project = await response.json<Project>();
    if (options.connected !== false) {
      await store.upsertProjectMapping({
        projectId: project.id,
        hostId: null,
        t3ProjectId: `t3-${key.toLowerCase()}`,
        t3ProjectTitle: name,
      });
    }
    return project;
  }

  async function createTask(projectId: string, title: string, extra: Record<string, unknown> = {}): Promise<Task> {
    const response = await post("/api/tasks", { projectId, title, ...extra });
    expect(response.status).toBe(201);
    return await response.json<Task>();
  }

  async function getTask(id: string): Promise<Task> {
    return await (await request(`/api/tasks/${id}`)).json<Task>();
  }

  async function mapLevelModels(): Promise<void> {
    await store.setRunLevelModel({ levelKey: "cheap", hostId: null, selection: CHEAP_SELECTION });
    await store.setRunLevelModel({ levelKey: "standard", hostId: null, selection: STANDARD_SELECTION });
    await store.setRunLevelModel({ levelKey: "strong", hostId: null, selection: STRONG_SELECTION });
  }

  async function enableRouter(): Promise<void> {
    const encrypted = await encryptT3Token(ROUTER_TOKEN, TEST_T3_ENCRYPTION_KEY);
    await store.saveAiRouterSettings({
      baseUrl: ROUTER_BASE_URL,
      model: ROUTER_MODEL,
      apiStyle: "cloudflare-run",
      encryptedApiToken: encrypted.ciphertext,
      tokenIv: encrypted.iv,
      tokenLast4: ROUTER_TOKEN.slice(-4),
      enabled: true,
    });
  }

  function rowOf(rows: readonly PlanRow[], code: string): PlanRow {
    const row = rows.find((candidate) => candidate.code === code);
    if (!row) throw new Error(`Expected a plan row for ${code}`);
    return row;
  }

  async function listQueues(query = ""): Promise<QueueBody[]> {
    const response = await request(`/api/work-queues${query}`);
    expect(response.status).toBe(200);
    return await response.json<QueueBody[]>();
  }

  describe("POST /api/work-queue/plan", () => {
    it("resolves codes across projects, reports unknown keys and routes unprofiled tasks", async () => {
      await mapLevelModels();
      await enableRouter();
      const bit = await createProject("Bitig", "BIT");
      const web = await createProject("Website", "WEB", { connected: false });
      const first = await createTask(bit.id, "First");
      const second = await createTask(bit.id, "Second", { dependsOn: [first.id] });
      const pending = await createTask(bit.id, "Pending", { pendingApproval: true });
      const finished = await createTask(bit.id, "Finished", { status: "done" });
      await createTask(web.id, "Unmapped project task");
      await store.saveTaskRunProfile({
        taskId: first.id,
        level: "strong",
        touches: ["apps/web/src/**"],
        source: "manual",
      });

      const response = await post("/api/work-queue/plan", {
        prompt: "Start BIT-1 to BIT-5, WEB-1 and KOM-3",
      });

      expect(response.status).toBe(200);
      const plan = await response.json<PlanBody>();
      expect(plan.parse.items.map((item) => item.code)).toEqual(["BIT-1", "BIT-2", "BIT-3", "BIT-4", "BIT-5", "WEB-1"]);
      expect(plan.parse.unknownKeys.map((unknown) => unknown.key)).toEqual(["KOM"]);
      expect(plan.rows.map((row) => [row.code, row.classification])).toEqual([
        ["BIT-1", "ready"],
        ["BIT-2", "after_queued_task"],
        ["BIT-3", "needs_approval"],
        ["BIT-4", "done"],
        ["BIT-5", "not_found"],
        ["WEB-1", "project_not_connected"],
      ]);
      expect(rowOf(plan.rows, "BIT-2").related).toEqual(["BIT-1"]);
      expect(rowOf(plan.rows, "BIT-3").queueable).toBe(false);
      expect(rowOf(plan.rows, "BIT-4").run).toBeUndefined();

      // The manual profile is kept; only the two unprofiled tasks are routed.
      expect(plan.routing).toEqual({ enabled: true, attempted: 2, failed: 0 });
      expect(router.profileCalls).toBe(2);
      expect(rowOf(plan.rows, "BIT-1").run).toMatchObject({ level: "strong", model: "model-strong", source: "manual" });
      expect(rowOf(plan.rows, "BIT-2").run).toMatchObject({
        level: "standard",
        model: "model-standard",
        effort: "high",
        source: "router",
      });
      expect(rowOf(plan.rows, "BIT-2").run?.note).toBeUndefined();
      expect((await store.getTaskRunProfile(first.id))?.source).toBe("manual");
      expect(await store.getTaskRunProfile(second.id)).toMatchObject({ source: "router", level: "standard" });
      expect(await store.getTaskRunProfile(pending.id)).toMatchObject({ source: "router" });
      expect(await store.getTaskRunProfile(finished.id)).toBeUndefined();

      expect(plan.lanes).toHaveLength(1);
      expect(plan.lanes[0]).toMatchObject({ projectKey: "BIT", needsQueueUmbrella: true });
      expect(plan.lanes[0]?.waves[0]?.codes).toContain("BIT-1");
      expect(plan.lanes[0]?.waves[0]?.codes).not.toContain("BIT-2");

      // Planning writes nothing but router profiles.
      expect(await listQueues("?all=true")).toEqual([]);
      expect((await getTask(pending.id)).pendingApproval).toBe(true);
      expect((await getTask(second.id)).parentId).toBeUndefined();
    });

    it("falls back to the project default level, else the lowest level, when the router fails", async () => {
      await mapLevelModels();
      await enableRouter();
      router.profile = () => new Response("upstream down", { status: 500 });
      const bit = await createProject("Bitig", "BIT");
      const web = await createProject("Website", "WEB");
      await store.upsertProjectRunSettings(bit.id, { defaultRunLevel: "standard" });
      const withDefault = await createTask(bit.id, "Project default");
      const lowest = await createTask(web.id, "Lowest level");

      const response = await post("/api/work-queue/plan", { prompt: "BIT-1, WEB-1" });

      expect(response.status).toBe(200);
      const plan = await response.json<PlanBody>();
      expect(plan.routing).toEqual({ enabled: true, attempted: 2, failed: 2 });
      expect(rowOf(plan.rows, "BIT-1").run).toMatchObject({
        level: "standard",
        model: "model-standard",
        source: "default",
        note: "default, not routed",
      });
      expect(rowOf(plan.rows, "WEB-1").run).toMatchObject({
        level: "cheap",
        model: "model-cheap",
        source: "default",
        note: "default, not routed",
      });
      expect(rowOf(plan.rows, "BIT-1").queueable).toBe(true);
      expect(await store.getTaskRunProfile(withDefault.id)).toBeUndefined();
      expect(await store.getTaskRunProfile(lowest.id)).toBeUndefined();
    });

    it("plans without the router when it is not configured and never calls it", async () => {
      const bit = await createProject("Bitig", "BIT");
      await createTask(bit.id, "Only task");

      const response = await post("/api/work-queue/plan", { prompt: "BIT-1 and the header fixes" });

      const plan = await response.json<PlanBody>();
      expect(plan.routing).toEqual({ enabled: false, attempted: 0, failed: 0 });
      expect(plan.parse.fallback).toBe("router_unavailable");
      expect(plan.parse.warnings.join(" ")).toContain("AI parse fallback skipped");
      expect(rowOf(plan.rows, "BIT-1").run).toMatchObject({ level: "cheap", model: null, source: "default" });
      expect(router.profileCalls + router.parseCalls).toBe(0);
    });

    it("asks the parse model only when the deterministic parser leaves words unplaced", async () => {
      await enableRouter();
      const bit = await createProject("Bitig", "BIT");
      await createTask(bit.id, "One");
      await createTask(bit.id, "Two");
      router.parse = () =>
        jsonResponse({ success: true, result: { response: JSON.stringify({ codes: ["BIT-2"], ranges: [] }) } });

      const plan = await (await post("/api/work-queue/plan", { prompt: "BIT-1 and the second one" })).json<PlanBody>();

      expect(router.parseCalls).toBe(1);
      expect(plan.parse.fallback).toBe("applied");
      expect(plan.rows.map((row) => row.code)).toEqual(["BIT-1", "BIT-2"]);
    });

    it("rejects an empty prompt and unknown body keys", async () => {
      expect((await post("/api/work-queue/plan", { prompt: "   " })).status).toBe(400);
      expect((await post("/api/work-queue/plan", { prompt: "BIT-1", lanes: [] })).status).toBe(400);
    });
  });

  describe("POST /api/work-queue", () => {
    it("replans on the server, approves ticked tasks, saves overrides and creates lane umbrellas", async () => {
      await mapLevelModels();
      const bit = await createProject("Bitig", "BIT");
      const web = await createProject("Website", "WEB");
      const first = await createTask(bit.id, "First");
      const ticked = await createTask(bit.id, "Ticked", { pendingApproval: true });
      const unticked = await createTask(bit.id, "Unticked", { pendingApproval: true });
      const dependent = await createTask(bit.id, "Dependent", { dependsOn: [first.id] });
      const finished = await createTask(bit.id, "Finished", { status: "done" });
      const single = await createTask(web.id, "Single lane task");

      const response = await post("/api/work-queue", {
        prompt: "Start BIT-1 to BIT-5, BIT-9 and WEB-1",
        // A client cannot queue a finished or missing task by listing it.
        items: ["BIT-1", "bit-2", "BIT-3", "#BIT-4", "BIT-5", "BIT-9", "WEB-1"],
        approvals: ["BIT-2", "BIT-5"],
        overrides: [
          { code: "BIT-1", level: "strong" },
          { code: "BIT-5", level: "strong" },
        ],
      });

      expect(response.status).toBe(201);
      const body = await response.json<ConfirmBody>();
      expect(body.approved).toEqual(["BIT-2"]);
      expect(body.queue.state).toBe("active");
      expect(body.queue.prompt).toBe("Start BIT-1 to BIT-5, BIT-9 and WEB-1");
      expect(body.queue.entries.map((entry) => entry.taskCode).sort()).toEqual(["BIT-1", "BIT-2", "BIT-4", "WEB-1"]);
      expect(body.queue.entries.map((entry) => entry.position)).toEqual([0, 1, 2, 3]);
      expect(body.queue.entries.every((entry) => entry.state === "waiting")).toBe(true);
      expect(body.plan.rows.map((row) => row.code)).not.toContain("BIT-3");

      // One umbrella for the BIT lane (three tasks); the single WEB task runs on its own.
      expect(body.umbrellas).toHaveLength(1);
      const umbrellaView = body.umbrellas[0];
      if (!umbrellaView) throw new Error("Expected a queue umbrella");
      expect(umbrellaView).toMatchObject({ projectId: bit.id, title: "Queue: BIT-1, BIT-2, BIT-4" });
      expect([...umbrellaView.children].sort()).toEqual(["BIT-1", "BIT-2", "BIT-4"]);
      const umbrella = await getTask(umbrellaView.taskId);
      expect(umbrella.labels).toEqual(["work-queue"]);
      expect(umbrella.pendingApproval).toBeUndefined();
      expect(umbrella.status).toBe("todo");
      expect(umbrella.dependsOn).toBeUndefined();
      for (const task of [first, ticked, dependent]) {
        expect((await getTask(task.id)).parentId).toBe(umbrella.id);
      }
      for (const entry of body.queue.entries) {
        expect(entry.umbrellaTaskId).toBe(entry.lane === bit.id ? umbrella.id : null);
      }
      expect((await getTask(single.id)).parentId).toBeUndefined();

      // The ticked task is approved by the signed-in person; the unticked one is untouched.
      const approvedTask = await getTask(ticked.id);
      expect(approvedTask.pendingApproval).toBeUndefined();
      expect(approvedTask.activity?.at(-1)).toMatchObject({ action: "updated" });
      expect(approvedTask.activity?.at(-1)?.userId).toBeDefined();
      const untickedTask = await getTask(unticked.id);
      expect(untickedTask.pendingApproval).toBe(true);
      expect(untickedTask.parentId).toBeUndefined();

      // The override is a manual profile and decides the snapshotted selection.
      expect(await store.getTaskRunProfile(first.id)).toMatchObject({ source: "manual", level: "strong" });
      expect(await store.getTaskRunProfile(finished.id)).toBeUndefined();
      const firstEntry = body.queue.entries.find((entry) => entry.taskId === first.id);
      expect(firstEntry?.resolvedSelection).toMatchObject(STRONG_SELECTION);
      const singleEntry = body.queue.entries.find((entry) => entry.taskId === single.id);
      expect(singleEntry?.resolvedSelection).toMatchObject(CHEAP_SELECTION);
      expect(router.profileCalls + router.parseCalls).toBe(0);
    });

    it("does not queue a task twice and skips tasks that are queued or running", async () => {
      const bit = await createProject("Bitig", "BIT");
      const queued = await createTask(bit.id, "Queued");
      const running = await createTask(bit.id, "Running");
      const fresh = await createTask(bit.id, "Fresh");
      await store.saveAgentRun({
        id: defaultIdGenerator(),
        taskId: running.id,
        t3ProjectId: "t3-bit",
        threadId: "thread-running",
        state: "working",
        startedAt: Date.now(),
        updatedAt: Date.now(),
      });

      const firstConfirm = await post("/api/work-queue", { prompt: "BIT-1 and BIT-2", items: ["BIT-1", "BIT-2"] });
      expect(firstConfirm.status).toBe(201);
      const firstBody = await firstConfirm.json<ConfirmBody>();
      expect(firstBody.queue.entries.map((entry) => entry.taskCode)).toEqual(["BIT-1"]);
      expect(firstBody.umbrellas).toEqual([]);
      expect(rowOf(firstBody.plan.rows, "BIT-2").classification).toBe("already_running");

      // The same prompt again has nothing left to queue.
      const repeat = await post("/api/work-queue", { prompt: "BIT-1 and BIT-2", items: ["BIT-1", "BIT-2"] });
      expect(repeat.status).toBe(409);
      const repeatBody = await repeat.json<{ error: string; plan: PlanBody }>();
      expect(repeatBody.error).toBe("nothing_to_queue");
      expect(rowOf(repeatBody.plan.rows, "BIT-1").classification).toBe("already_queued");
      expect(await listQueues()).toHaveLength(1);

      // A mixed list queues only the new task.
      const mixed = await post("/api/work-queue", { prompt: "BIT-1 to BIT-3", items: ["BIT-1", "BIT-2", "BIT-3"] });
      expect(mixed.status).toBe(201);
      const mixedBody = await mixed.json<ConfirmBody>();
      expect(mixedBody.queue.entries.map((entry) => entry.taskId)).toEqual([fresh.id]);
      expect(mixedBody.umbrellas).toEqual([]);
      expect((await getTask(queued.id)).parentId).toBeUndefined();
    });

    it("rejects a client-sent plan, an unknown override level and malformed codes", async () => {
      const bit = await createProject("Bitig", "BIT");
      await createTask(bit.id, "Only");

      const withPlan = await post("/api/work-queue", {
        prompt: "BIT-1",
        items: ["BIT-1"],
        lanes: [{ projectId: bit.id, codes: ["BIT-1"] }],
      });
      expect(withPlan.status).toBe(400);

      const badCode = await post("/api/work-queue", { prompt: "BIT-1", items: ["BIT-1; DROP"] });
      expect(badCode.status).toBe(400);

      const badLevel = await post("/api/work-queue", {
        prompt: "BIT-1",
        items: ["BIT-1"],
        overrides: [{ code: "BIT-1", level: "imaginary" }],
      });
      expect(badLevel.status).toBe(400);
      expect(await listQueues("?all=true")).toEqual([]);
    });
  });

  describe("queue and item controls", () => {
    async function confirmThree(): Promise<{ body: ConfirmBody; tasks: Task[]; project: Project }> {
      const project = await createProject("Bitig", "BIT");
      const tasks = [
        await createTask(project.id, "One"),
        await createTask(project.id, "Two"),
        await createTask(project.id, "Three"),
      ];
      const response = await post("/api/work-queue", { prompt: "BIT-1 to BIT-3", items: ["BIT-1", "BIT-2", "BIT-3"] });
      expect(response.status).toBe(201);
      return { body: await response.json<ConfirmBody>(), tasks, project };
    }

    it("lists open queues and pauses, resumes and cancels them", async () => {
      const { body, tasks } = await confirmThree();
      const queueId = body.queue.id;
      const umbrellaId = body.umbrellas[0]?.taskId;

      const listed = await listQueues();
      expect(listed.map((queue) => queue.id)).toEqual([queueId]);
      expect(listed[0]?.entries.map((entry) => entry.taskCode)).toEqual(["BIT-1", "BIT-2", "BIT-3"]);

      const paused = await post(`/api/work-queues/${queueId}/pause`);
      expect(paused.status).toBe(200);
      expect((await paused.json<QueueBody>()).state).toBe("paused");
      expect((await post(`/api/work-queues/${queueId}/pause`)).status).toBe(400);
      expect((await (await post(`/api/work-queues/${queueId}/resume`)).json<QueueBody>()).state).toBe("active");

      const cancelled = await post(`/api/work-queues/${queueId}/cancel`);
      expect(cancelled.status).toBe(200);
      const cancelledBody = await cancelled.json<QueueBody>();
      expect(cancelledBody.state).toBe("cancelled");
      expect(cancelledBody.entries.every((entry) => entry.state === "cancelled")).toBe(true);
      // Tasks that never started go back to the backlog as they were.
      for (const task of tasks) {
        expect((await getTask(task.id)).parentId).toBeUndefined();
      }
      expect(umbrellaId).toBeDefined();

      expect(await listQueues()).toEqual([]);
      expect((await listQueues("?all=true")).map((queue) => queue.id)).toEqual([queueId]);
      expect((await post(`/api/work-queues/${queueId}/resume`)).status).toBe(400);
      expect((await post(`/api/work-queues/${defaultIdGenerator()}/pause`)).status).toBe(404);

      // A cancelled queue frees its tasks for a new one.
      const again = await post("/api/work-queue", { prompt: "BIT-1", items: ["BIT-1"] });
      expect(again.status).toBe(201);
    });

    it("skips an entry, detaches its task and retries it as a new entry", async () => {
      await mapLevelModels();
      const { body, tasks } = await confirmThree();
      const umbrellaId = body.umbrellas[0]?.taskId;
      const target = body.queue.entries[1];
      const targetTask = tasks[1];
      if (!target || !targetTask || !umbrellaId) throw new Error("Expected a queued entry under an umbrella");

      expect((await post(`/api/work-queue-items/${target.id}/retry`)).status).toBe(400);

      const skipped = await post(`/api/work-queue-items/${target.id}/skip`);
      expect(skipped.status).toBe(200);
      expect(await skipped.json()).toMatchObject({ id: target.id, state: "skipped", taskCode: "BIT-2" });
      expect((await getTask(targetTask.id)).parentId).toBeUndefined();
      expect((await post(`/api/work-queue-items/${target.id}/skip`)).status).toBe(400);

      expect((await post(`/api/work-queue-items/${target.id}/retry`, { level: "imaginary" })).status).toBe(400);
      const retried = await post(`/api/work-queue-items/${target.id}/retry`, { level: "strong" });
      expect(retried.status).toBe(201);
      const retriedBody = await retried.json<QueueBody["entries"][number]>();
      expect(retriedBody).toMatchObject({
        taskId: targetTask.id,
        state: "waiting",
        position: 3,
        umbrellaTaskId: umbrellaId,
      });
      expect(retriedBody.id).not.toBe(target.id);
      expect(retriedBody.resolvedSelection).toMatchObject(STRONG_SELECTION);
      expect((await getTask(targetTask.id)).parentId).toBe(umbrellaId);

      const [queue] = await listQueues();
      expect(queue?.entries.map((entry) => entry.state)).toEqual(["waiting", "skipped", "waiting", "waiting"]);
      expect((await post(`/api/work-queue-items/${defaultIdGenerator()}/skip`)).status).toBe(404);
      expect((await post(`/api/work-queue-items/${defaultIdGenerator()}/retry`)).status).toBe(404);
    });
  });

  describe("access", () => {
    it("requires authentication, blocks cross-site writes and keeps queues inside their organisation", async () => {
      const anonymous = await app.request(
        `${BASE_URL}/api/work-queue/plan`,
        { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: "BIT-1" }) },
        env,
      );
      expect(anonymous.status).toBe(401);
      expect((await app.request(`${BASE_URL}/api/work-queues`, {}, env)).status).toBe(401);

      const crossSite = await request("/api/work-queue", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
        body: JSON.stringify({ prompt: "BIT-1", items: ["BIT-1"] }),
      });
      expect(crossSite.status).toBe(403);

      const foreign = await new D1WorkQueueStore(env.DB, OTHER_ORG_ID).createQueue({
        id: defaultIdGenerator(),
        createdBy: "someone-else",
        prompt: "OTHER-1",
        now: Date.now(),
      });
      expect(await listQueues("?all=true")).toEqual([]);
      expect((await post(`/api/work-queues/${foreign.id}/cancel`)).status).toBe(404);
      expect((await new D1WorkQueueStore(env.DB, OTHER_ORG_ID).getQueue(foreign.id))?.state).toBe("planning");
    });
  });
});
