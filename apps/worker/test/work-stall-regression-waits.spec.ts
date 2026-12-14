import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { D1NotificationStore, D1OrganisationStore } from "@bitig/storage-d1";
import { runScheduledWorkStallSweep } from "../src/work-stall/scheduled";
import { calls, deps, events, queue, queues, setUp, sim, storage, task } from "./helpers/work-queue-dispatch";
import { MINUTE_MS, openStalls, stallsAfter, startedRun } from "./helpers/work-stalls";

const stallEvents = () => events.flatMap((event) => (event.type === "work_stall.updated" ? [event.stall] : []));

const MEMBER_ID = "01940000-0000-7000-8000-000000000458";

async function seedOrgMember(): Promise<string> {
  await env.DB.prepare(
    "INSERT INTO users (id, email, username, display_name, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'active', ?, ?)",
  )
    .bind(MEMBER_ID, "member@bitig.test", "member", "Member", sim.tick, sim.tick)
    .run();
  await new D1OrganisationStore(env.DB).addMember(DEFAULT_ORGANISATION_ID, MEMBER_ID, "owner");
  return MEMBER_ID;
}

async function listStalledNotifications() {
  const page = await new D1NotificationStore(env.DB, DEFAULT_ORGANISATION_ID).list(MEMBER_ID);
  return page.items.filter((item) => item.kind === "work_stalled");
}

async function seedLegitimateWaits(): Promise<void> {
  // 1. in_progress with NO T3 run (person or agent outside T3).
  await storage.updateTask((await task("EXT")).id, { status: "in_progress" });

  // 2. needsHuman.
  const humanTask = await task("HUM");
  await storage.updateTask(humanTask.id, { needsHuman: "Need a product decision" });
  await startedRun(humanTask, "finished");

  // 3. pendingApproval.
  const approvalTask = await task("APR");
  await storage.updateTask(approvalTask.id, { pendingApproval: true });
  await startedRun(approvalTask, "finished");

  // 4. person-paused run.
  const paused = await task("PAU");
  await startedRun(paused, "finished");
  await env.DB.prepare("UPDATE agent_runs SET pause_requested = 1 WHERE task_id = ?").bind(paused.id).run();

  // 5. progressing dependency (queued dependent waits on running dependency).
  const dep = await task("DEP");
  await startedRun(dep, "working");
  const dependent = await task("BLK");
  await storage.updateTask(dependent.id, { dependsOn: [dep.id] });
  await queue([dependent]);

  // 6. umbrella with a running child.
  const umbrella = await task("UMB");
  await startedRun(umbrella, "waiting_subagent");
  const child = await storage.saveTask({
    projectId: umbrella.projectId,
    title: "Running child",
    parentId: umbrella.id,
  });
  await startedRun(child, "working");

  // 7. provider limit with a future resumeAt.
  const limited = await task("LIM");
  await startedRun(limited, "limited");
  await env.DB.prepare("UPDATE agent_runs SET resume_at = ? WHERE task_id = ?")
    .bind(sim.tick + 120 * MINUTE_MS, limited.id)
    .run();
}

describe("stalled task, queue timeout, and legitimate-wait regressions (#BIT-458)", () => {
  beforeEach(setUp);

  it("flags an in_progress task whose T3 run ended, sends one deduped notification, and never auto-acts", async () => {
    await seedOrgMember();
    const ended = await task("END");
    const external = await task("OUT");
    await storage.updateTask(external.id, { status: "in_progress" });
    await startedRun(ended, "failed");

    await runScheduledWorkStallSweep(env, { fetchFn: deps.fetchFn, now: () => sim.tick });
    const [stall] = await openStalls();
    expect(stall).toMatchObject({ subject: "task", subjectId: ended.id, taskId: ended.id, code: "run_ended" });
    expect(stall?.reason).toContain("END-1");
    expect(await listStalledNotifications()).toHaveLength(1);

    // Repeating sweeps preserves the same stall id, emits no second notification, and never restarts/skips/removes.
    sim.tick += 20 * MINUTE_MS;
    await runScheduledWorkStallSweep(env, { fetchFn: deps.fetchFn, now: () => sim.tick });
    expect(await openStalls()).toEqual([stall]);
    expect(await listStalledNotifications()).toHaveLength(1);
    expect(calls.filter((call) => call.name !== "t3_thread_read")).toEqual([]);
    expect((await storage.getTask(ended.id))?.status).toBe("in_progress");
    expect((await storage.getTask(external.id))?.status).toBe("in_progress");
  });

  it("flags an active queue with no progress after STALLED_QUEUE_MINUTES (default 30) and never modifies it", async () => {
    const waiting = await task("IDL");
    const { id: queueId, entries } = await queue([waiting]);
    const entryId = entries[0]?.id ?? "";

    // Before 30 minutes, even if waitingReason churned recently, the queue is not flagged.
    sim.tick += 29 * MINUTE_MS;
    await env.DB.prepare("UPDATE work_queue_items SET waiting_reason = ?, updated_at = ? WHERE id = ?")
      .bind("Still waiting", sim.tick, entryId)
      .run();
    expect(await stallsAfter(0)).toEqual([]);

    // At 30 minutes, queue_no_progress opens with a stable id and plain-words reason.
    const [stall] = await stallsAfter(1);
    expect(stall).toMatchObject({
      subject: "queue",
      subjectId: queueId,
      queueId,
      taskId: null,
      code: "queue_no_progress",
    });
    expect(stall?.reason).toContain("30 minutes");
    expect(stallEvents()).toEqual([stall]);

    // Later sweeps keep the same id, emit no duplicate event, and leave the queue untouched.
    expect(await stallsAfter(10)).toEqual([stall]);
    expect(stallEvents()).toEqual([stall]);
    expect((await queues.getQueue(queueId))?.state).toBe("active");
    expect((await queues.listEntries(queueId))[0]?.state).toBe("waiting");
    expect(calls).toEqual([]);
  });

  it("does not flag any legitimate wait: no T3 run, needsHuman, pendingApproval, paused, progressing dep, running child, future resumeAt", async () => {
    await seedLegitimateWaits();
    expect(await stallsAfter(0)).toEqual([]);
    expect(await stallsAfter(60)).toEqual([]);
  });
});
