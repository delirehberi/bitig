import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator, type Project, type Task } from "@bitig/core";
import { D1WorkQueueStore } from "@bitig/storage-d1";
import {
  BASE_URL,
  OTHER_ORG_ID,
  STRONG_SELECTION,
  type QueueBody,
  type ConfirmBody,
  app,
  setUp,
  request,
  post,
  createProject,
  createTask,
  getTask,
  mapLevelModels,
  listQueues,
} from "./helpers/work-queue-routes";

describe("Work queue REST routes (BIT-202)", () => {
  beforeEach(setUp);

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
