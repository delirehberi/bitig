import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator } from "@bitig/core";
import {
  CHEAP_SELECTION,
  STRONG_SELECTION,
  type PlanBody,
  type ConfirmBody,
  router,
  store,
  setUp,
  post,
  createProject,
  createTask,
  getTask,
  mapLevelModels,
  rowOf,
  listQueues,
} from "./helpers/work-queue-routes";

describe("Work queue REST routes (BIT-202)", () => {
  beforeEach(setUp);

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
});
