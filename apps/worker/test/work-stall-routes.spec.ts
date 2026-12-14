import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type DetectedWorkStall, type Task } from "@bitig/core";
import { D1WorkStallStore } from "@bitig/storage-d1";
import {
  app,
  BASE_URL,
  createProject,
  createTask,
  getTask,
  OTHER_ORG_ID,
  post,
  request,
  setUp,
  store,
} from "./helpers/work-queue-routes";

const HOUR_MS = 60 * 60 * 1000;

describe("Work stall REST routes (#BIT-456)", () => {
  let stuck: Task;

  beforeEach(async () => {
    await setUp();
    const project = await createProject("Bitig", "BIT");
    stuck = await createTask(project.id, "Stuck task");
    const endedAt = Date.now() - HOUR_MS;
    await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: stuck.id,
      t3ProjectId: "project",
      threadId: "thread",
      state: "failed",
      startedAt: endedAt,
      updatedAt: endedAt,
    });
    const patched = await request(`/api/tasks/${stuck.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "in_progress" }),
    });
    expect(patched.status).toBe(200);
  });

  function stallOf(taskId: string): DetectedWorkStall {
    const subject = { subject: "task", subjectId: taskId, taskId, queueId: null, queueEntryId: null } as const;
    return { ...subject, code: "run_ended", reason: "The run failed.", since: "2026-12-14T09:00:00.000Z" };
  }

  it("lists open stalls with the actions a person can take, and skips one", async () => {
    const [stored] = await new D1WorkStallStore(env.DB, DEFAULT_ORGANISATION_ID).sync(
      [],
      [stallOf(stuck.id)],
      Date.now(),
    );
    const listed = await request("/api/work-stalls");
    expect(await listed.json()).toMatchObject([
      { id: stored?.id, taskCode: "BIT-1", taskTitle: "Stuck task", actions: ["restart", "skip"], clearedAt: null },
    ]);

    expect((await post(`/api/work-stalls/${stored?.id ?? ""}/remove`)).status).toBe(409);
    const skipped = await post(`/api/work-stalls/${stored?.id ?? ""}/skip`);
    expect(skipped.status).toBe(200);
    expect(await skipped.json()).toMatchObject({
      id: stored?.id,
      actions: [],
      clearedAt: expect.any(String) as string,
    });
    expect((await getTask(stuck.id)).status).toBe("todo");
    expect(await (await request("/api/work-stalls")).json()).toEqual([]);
    expect((await post(`/api/work-stalls/${stored?.id ?? ""}/skip`)).status).toBe(409);
  });

  it("requires a signed-in person and hides other organisations' stalls", async () => {
    await env.DB.prepare("INSERT INTO organisations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?)")
      .bind(OTHER_ORG_ID, "Other", "other", Date.now(), Date.now())
      .run();
    const foreign = new D1WorkStallStore(env.DB, OTHER_ORG_ID);
    const [stall] = await foreign.sync([], [stallOf(stuck.id)], Date.now());
    if (!stall) throw new Error("expected the other organisation's stall to be stored");
    expect((await app.request(`${BASE_URL}/api/work-stalls`, {}, env)).status).toBe(401);
    expect(await (await request("/api/work-stalls")).json()).toEqual([]);
    expect((await post(`/api/work-stalls/${stall.id}/skip`)).status).toBe(404);
    expect(await foreign.listOpen()).toEqual([stall]);
    expect((await getTask(stuck.id)).status).toBe("in_progress");
  });
});
