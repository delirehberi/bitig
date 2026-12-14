import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { NotificationPageSchema, type WorkStallAction, type WorkStall } from "@bitig/core";
import { runScheduledWorkStallSweep } from "../src/work-stall/scheduled";
import {
  type ConfirmResponse,
  createMappedProject,
  createTask,
  getQueues,
  getTask,
  host,
  postJson,
  reportGit,
  request,
  required,
  runFor,
  saveAgentProfile,
  setUp,
} from "./helpers/work-queue-e2e";

interface WorkStallView extends WorkStall {
  actions: WorkStallAction[];
  taskCode?: string;
  taskTitle?: string;
}

async function listStalls(): Promise<WorkStallView[]> {
  const response = await request("/api/work-stalls");
  expect(response.status).toBe(200);
  return response.json<WorkStallView[]>();
}

async function listStalledNotifications() {
  const response = await request("/api/notifications");
  expect(response.status).toBe(200);
  const page = NotificationPageSchema.parse(await response.json());
  return page.items.filter((item) => item.kind === "work_stalled");
}

async function startTwoTaskDashboardQueue(options: { dependentSecond?: boolean } = {}) {
  const project = await createMappedProject("Bitig", "BIT");
  const first = await createTask(project.id, "First ready child", { order: 1 });
  const second = await createTask(project.id, "Second child", {
    order: 2,
    ...(options.dependentSecond ? { dependsOn: [first.id] } : {}),
  });
  await saveAgentProfile(first.id, "standard", "packages/core/**");
  await saveAgentProfile(second.id, "standard", "apps/web/**");

  const confirm = await postJson("/api/work-queue", {
    prompt: "Run BIT-1 and BIT-2",
    items: ["BIT-1", "BIT-2"],
    approvals: [],
    overrides: [],
  });
  expect(confirm.status).toBe(201);
  const confirmed = await confirm.json<ConfirmResponse>();
  const umbrella = required(confirmed.umbrellas[0], "queue umbrella");
  const umbrellaLaunch = required(host.launches[0], "umbrella launch");
  return { first, second, umbrella, umbrellaLaunch };
}

describe("stalled umbrella and dashboard queue regressions (#BIT-458)", () => {
  beforeEach(setUp);

  it("reproduces 2026-12-11 (missing headSha): flags umbrella_missing_git in one cycle, sends one notification, never auto-acts", async () => {
    const { umbrella, umbrellaLaunch } = await startTwoTaskDashboardQueue();
    host.finishThread(umbrellaLaunch.threadId);

    // One check cycle reconciles the ended umbrella and detects the stall immediately.
    expect((await request("/api/t3/runs")).status).toBe(200);
    const stall = required((await listStalls())[0], "umbrella stall");
    expect(stall).toMatchObject({
      subject: "task",
      subjectId: umbrella.taskId,
      taskId: umbrella.taskId,
      taskCode: "BIT-3",
      code: "umbrella_missing_git",
      actions: ["restart", "skip"],
      clearedAt: null,
    });
    expect(stall.reason).toContain("BIT-3");
    expect(stall.reason).toContain("headSha");

    // Exactly one work_stalled notification is recorded; repeated polls and cron sweeps keep the same id and stay silent.
    const notifications = await listStalledNotifications();
    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toMatchObject({ kind: "work_stalled", taskRef: "BIT-3", body: stall.reason });

    expect((await request("/api/t3/runs")).status).toBe(200);
    await runScheduledWorkStallSweep(env, { fetchFn: host.fetchFn });
    const afterRefresh = required((await listStalls())[0], "stall after refresh");
    expect(afterRefresh.id).toBe(stall.id);
    expect(await listStalledNotifications()).toHaveLength(1);

    // Detection never restarts, skips, or removes work on its own.
    expect(host.sends).toHaveLength(0);
    expect((await getTask(umbrella.taskId)).status).toBe("in_progress");
    const activeQueue = required((await getQueues())[0], "active queue");
    expect(activeQueue.state).toBe("active");
    expect(activeQueue.entries.map((entry) => entry.state)).toEqual(["waiting", "waiting"]);

    // Person-triggered restart asks for report_t3_git_metadata, clears the auto-flagged needsHuman notice and clears the stall.
    const restarted = await postJson(`/api/work-stalls/${stall.id}/restart`);
    expect(restarted.status).toBe(200);
    expect(host.sends).toHaveLength(1);
    expect(required(host.sends[0], "restart send").message).toContain("report_t3_git_metadata");
    expect((await getTask(umbrella.taskId)).needsHuman).toBeUndefined();
    expect((await runFor(umbrella.taskId)).state).toBe("working");
    expect(await listStalls()).toEqual([]);
  });

  it("reproduces 2026-12-11 (dirty worktree): flags umbrella_missing_git on dirty: true and dedupes across cron refreshes", async () => {
    const { umbrella, umbrellaLaunch } = await startTwoTaskDashboardQueue();
    const umbrellaRun = await runFor(umbrella.taskId);
    const reported = await reportGit({
      taskId: "BIT-3",
      runId: umbrellaRun.id,
      threadId: umbrellaLaunch.threadId,
      shaDigit: "a",
      extra: { dirty: true },
    });
    expect(reported.isError).toBeUndefined();
    host.finishThread(umbrellaLaunch.threadId);

    expect((await request("/api/t3/runs")).status).toBe(200);
    const [stall] = await listStalls();
    expect(stall).toMatchObject({ taskId: umbrella.taskId, code: "umbrella_missing_git" });
    expect(stall?.reason).toContain("dirty: false");
    expect(await listStalledNotifications()).toHaveLength(1);

    await runScheduledWorkStallSweep(env, { fetchFn: host.fetchFn });
    expect((await listStalls())[0]?.id).toBe(stall?.id);
    expect(await listStalledNotifications()).toHaveLength(1);
    expect(host.sends).toHaveLength(0);
  });

  it("happy path: a dashboard queue starts its first ready child with no manual steps and stays unstalled", async () => {
    const { first, second, umbrella, umbrellaLaunch } = await startTwoTaskDashboardQueue({ dependentSecond: true });
    const umbrellaRun = await runFor(umbrella.taskId);
    const reported = await reportGit({
      taskId: "BIT-3",
      runId: umbrellaRun.id,
      threadId: umbrellaLaunch.threadId,
      shaDigit: "b",
    });
    expect(reported.isError).toBeUndefined();
    host.finishThread(umbrellaLaunch.threadId);

    // Next check cycle dispatches the first ready child (BIT-1) automatically — no manual start_ready_children call.
    expect((await request("/api/t3/runs")).status).toBe(200);
    expect(host.launches).toHaveLength(2);
    expect(host.launches[1]?.launchArgs.workspaceStrategy).toEqual({
      type: "worktree",
      baseRef: "bitig/BIT-3",
      branch: "bitig/BIT-1",
      startFromOrigin: false,
    });
    expect((await runFor(first.id)).state).toBe("working");
    expect((await runFor(umbrella.taskId)).state).toBe("waiting_subagent");

    const [activeQueue] = await getQueues();
    expect(activeQueue?.entries.find((entry) => entry.taskId === first.id)?.state).toBe("running");
    expect(activeQueue?.entries.find((entry) => entry.taskId === second.id)?.state).toBe("waiting");

    await runScheduledWorkStallSweep(env, { fetchFn: host.fetchFn });
    expect(await listStalls()).toEqual([]);
    expect(await listStalledNotifications()).toEqual([]);
  });
});
