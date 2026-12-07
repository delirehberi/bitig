import { beforeEach, describe, expect, it } from "vitest";
import {
  jsonResponse,
  type PlanBody,
  router,
  store,
  setUp,
  post,
  createProject,
  createTask,
  getTask,
  mapLevelModels,
  enableRouter,
  rowOf,
  listQueues,
} from "./helpers/work-queue-routes";

describe("Work queue REST routes (BIT-202)", () => {
  beforeEach(setUp);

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
});
