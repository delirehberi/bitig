import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, RealtimeEventSchema, defaultIdGenerator, type RealtimeEvent, type Task, type WorkQueueEntry } from "@bitig/core";
import { D1Storage, D1WorkQueueStore, T3D1Store } from "@bitig/storage-d1";
import { encryptT3Token } from "../src/t3/crypto";
import {
  dispatchQueuedTaskT3Run,
  handBackCompletedChildTask,
  launchTaskInT3,
  listT3RunsLive,
  reportChildMerge,
  startReadyChildrenInT3,
  type T3ServiceDeps,
} from "../src/t3/service";
import { shouldDispatchWorkQueuesAfter } from "../src/background";
import {
  checkWorkQueueLaunch,
  dispatchWorkQueues,
  hasWorkQueuesNeedingDispatch,
  reserveWorkQueueLaunch,
  WorkQueueCapReachedError,
  WorkQueueHeldError,
} from "../src/work-queue/dispatcher";
import { classifyLaunchError, formatAllProvidersAtLimit } from "../src/work-queue/provider-wait";
import { TEST_T3_ENCRYPTION_KEY } from "./constants";
import { resetD1Schema } from "./helpers/d1-migrations";

// Mirror the worker integration schema, including the queue and provider-failover migrations.
const HOST_ID = "queue-host";
const SECOND_HOST_ID = "other-host";
const TEST_TOKEN = "queue-test-token";
const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 16, 12);
const SELECTION = { providerInstanceId: "test-provider", model: "test-model" };

interface ToolCall { name: string; args: Record<string, unknown> }
type ToolOverride = { isError?: boolean; payload?: unknown; text?: string } | undefined;

describe("Work queue dispatcher (BIT-203)", () => {
  let store: T3D1Store;
  let queues: D1WorkQueueStore;
  let storage: D1Storage;
  let deps: T3ServiceDeps;
  let calls: ToolCall[];
  let events: RealtimeEvent[];
  let offline: boolean;
  let launchError: string | undefined;
  let onToolCall: ((name: string, args: Record<string, unknown>) => ToolOverride) | undefined;
  let tick: number;

  beforeEach(async () => {
    await resetD1Schema(env.DB);
    store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
    queues = new D1WorkQueueStore(env.DB, DEFAULT_ORGANISATION_ID);
    storage = new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId: DEFAULT_ORGANISATION_ID });
    calls = [];
    events = [];
    offline = false;
    launchError = undefined;
    onToolCall = undefined;
    tick = NOW;
    const fetchFn: typeof fetch = async (input, init) => {
      if (offline) throw new Error("Test host offline");
      const request = new Request(input, init);
      if (request.method === "DELETE") return new Response(null, { status: 204 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const body = await request.json<{ id?: number | string; method: string; params?: { name: string; arguments: Record<string, unknown> } }>();
      const headers = { "mcp-session-id": "queue-test-session" };
      if (body.method === "notifications/initialized") return new Response(null, { status: 202, headers });
      if (body.method === "initialize") return Response.json({ jsonrpc: "2.0", id: body.id, result: {
        protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "queue-test", version: "1" },
      } }, { headers });
      const name = body.params?.name ?? "";
      const args = body.params?.arguments ?? {};
      calls.push({ name, args });
      const override = onToolCall?.(name, args);
      if (override) {
        if (override.isError) {
          return Response.json({ jsonrpc: "2.0", id: body.id,
            result: { isError: true, content: [{ type: "text", text: override.text ?? "Error" }] } }, { headers });
        }
        return Response.json({ jsonrpc: "2.0", id: body.id,
          result: { content: [{ type: "text", text: override.text ?? JSON.stringify(override.payload ?? { ok: true }) }] } }, { headers });
      }
      if (name === "t3_thread_launch" && launchError) return Response.json({ jsonrpc: "2.0", id: body.id,
        result: { isError: true, content: [{ type: "text", text: launchError }] } }, { headers });
      const payload = name === "t3_thread_launch"
        ? { threadId: `thread-${String(calls.length)}`, link: `https://t3.test/threads/${String(calls.length)}` }
        : name === "orchestrator_capabilities"
          ? { providers: [{ providerInstanceId: SELECTION.providerInstanceId, driverKind: "codex", canRunChildTask: true, models: [{ id: SELECTION.model }] }] }
          : { ok: true, threads: [] };
      return Response.json({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } }, { headers });
    };
    deps = {
      store, storage, encryptionKey: TEST_T3_ENCRYPTION_KEY, fetchFn,
      now: () => tick, workQueue: { db: env.DB, orgId: DEFAULT_ORGANISATION_ID },
      dispatchingWorkQueue: true,
      publishRealtime: (event) => { events.push(RealtimeEventSchema.parse(event)); return Promise.resolve(); },
    };
    await host(HOST_ID);
  });

  async function host(id: string): Promise<void> {
    const encrypted = await encryptT3Token(TEST_TOKEN, TEST_T3_ENCRYPTION_KEY);
    await store.saveConnection({ id, orgId: DEFAULT_ORGANISATION_ID, mcpUrl: `https://${id}.test/mcp`, issuer: `https://${id}.test`,
      clientId: "test", encryptedAccessToken: encrypted.ciphertext, tokenIv: encrypted.iv, scope: "mcp:tools", expiresAt: NOW + HOUR_MS, now: NOW });
  }

  async function task(key: string, hostId = HOST_ID): Promise<Task> {
    const project = await storage.createProject({ name: key, key });
    await store.upsertProjectMapping({ projectId: project.id, hostId, t3ProjectId: `project-${key}`, t3ProjectTitle: key });
    return storage.saveTask({ projectId: project.id, title: `${key} task` });
  }

  async function queue(tasks: Task[], umbrellaTaskId?: string): Promise<{ id: string; entries: WorkQueueEntry[] }> {
    const created = await queues.createQueue({ id: defaultIdGenerator(), prompt: "test queue", createdBy: "test", now: tick });
    const entries: WorkQueueEntry[] = [];
    for (const [position, candidate] of tasks.entries()) {
      entries.push(await queues.addEntry({ id: defaultIdGenerator(), queueId: created.id, taskId: candidate.id, lane: candidate.projectId,
        position, resolvedSelection: SELECTION, umbrellaTaskId: umbrellaTaskId ?? null, now: tick }));
    }
    await queues.transitionQueue(created.id, "active", tick);
    return { id: created.id, entries };
  }

  async function dispatch(): Promise<void> { await dispatchWorkQueues({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID, t3: deps }); }
  function launches(): ToolCall[] { return calls.filter((call) => call.name === "t3_thread_launch"); }

  it("starts cross-project lanes in worktrees and delivers stable idempotency keys", async () => {
    const first = await task("ONE");
    const second = await task("TWO");
    const queued = await queue([first, second]);
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect(launches().map((call) => call.args.clientRequestId)).toEqual(queued.entries.map((entry) => `wq:${entry.id}`));
    expect(launches().map((call) => call.args.workspaceStrategy)).toEqual([
      { type: "worktree", baseRef: "HEAD", branch: "bitig/ONE-1" },
      { type: "worktree", baseRef: "HEAD", branch: "bitig/TWO-1" },
    ]);
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["running", "running"]);
    expect(events.some((event) => event.type === "work_queue_item.updated")).toBe(true);
  });

  it("reserves the last host slot atomically across concurrent dispatchers", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const first = await task("ONE");
    const second = await task("TWO");
    await queue([first, second]);
    await Promise.all([dispatch(), dispatch()]);
    expect(launches()).toHaveLength(1);
    expect((await store.listAgentRuns()).filter((run) => run.state === "working")).toHaveLength(1);
  });

  it("counts non-queue runs against the host cap and isolates other hosts", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const outside = await task("EXT");
    await store.saveAgentRun({ id: defaultIdGenerator(), taskId: outside.id, hostId: HOST_ID, t3ProjectId: "external",
      threadId: "external", state: "working", startedAt: tick, updatedAt: tick });
    const held = await task("ONE");
    await host(SECOND_HOST_ID);
    const free = await task("TWO", SECOND_HOST_ID);
    const queued = await queue([held, free]);
    await dispatch();
    expect(launches()).toHaveLength(1);
    expect((await queues.listEntries(queued.id))[0]?.waitingReason).toContain("cap");
    await store.updateAgentRunState(outside.id, { state: "finished", now: ++tick });
    await dispatch();
    expect(launches()).toHaveLength(2);
  });

  it("waits for dependencies and completes a successful single-task lane", async () => {
    const dependency = await task("DEP");
    const dependent = await task("NEXT");
    await storage.updateTask(dependent.id, { dependsOn: [dependency.id] });
    const queued = await queue([dependency, dependent]);
    await dispatch();
    expect(launches()).toHaveLength(1);
    await storage.completeTask(dependency.id);
    await store.updateAgentRunState(dependency.id, { state: "finished", now: ++tick });
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("done");
  });

  it("launches only the umbrella and requires a reported merge for its dependents", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const second = await storage.saveTask({ projectId: parent.projectId, title: "second", parentId: parent.id, dependsOn: [first.id] });
    const queued = await queue([first, second], parent.id);
    await dispatch();
    expect(launches()).toHaveLength(1);
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("working");
    expect(await store.getAgentRunByTaskId(first.id)).toBeUndefined();
    await storage.completeTask(first.id);
    await store.addAgentRunChild({ parentTaskId: parent.id, childTaskId: first.id, state: "done", startedAt: tick });
    await expect(checkWorkQueueLaunch(deps, second.id)).rejects.toThrow("merged");
    await reportChildMerge(deps, { parentTaskId: parent.id, childTaskId: first.id, mergedSha: "a".repeat(40) });
    await expect(checkWorkQueueLaunch(deps, second.id)).resolves.toBeDefined();
    expect((await queues.listEntries(queued.id))[1]?.state).toBe("waiting");
  });

  it("starts the next batch for an idle queue umbrella whose own child start hit the host cap", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 2);
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const second = await storage.saveTask({ projectId: parent.projectId, title: "second", parentId: parent.id, dependsOn: [first.id] });
    const queued = await queue([first, second], parent.id);
    await dispatch();
    const umbrellaRun = await store.getAgentRunByTaskId(parent.id);
    if (!umbrellaRun) throw new Error("Expected umbrella run");
    await store.updateAgentRunGitMetadata(parent.id, umbrellaRun.id, umbrellaRun.threadId,
      { branch: "bitig/UMB-1", headSha: "a".repeat(40), worktreePath: "/tmp/umb", dirty: false }, ++tick);
    await storage.completeTask(first.id);
    await store.addAgentRunChild({ parentTaskId: parent.id, childTaskId: first.id, state: "done", startedAt: tick });
    await reportChildMerge(deps, { parentTaskId: parent.id, childTaskId: first.id, mergedSha: "a".repeat(40) });
    // Two unrelated sessions fill the host while the umbrella merges, so its own start is held.
    const outsiders: Task[] = [];
    for (const key of ["EXA", "EXB"]) {
      const outside = await task(key);
      outsiders.push(outside);
      await store.saveAgentRun({ id: defaultIdGenerator(), taskId: outside.id, hostId: HOST_ID, t3ProjectId: key,
        threadId: key, state: "working", startedAt: tick, updatedAt: tick });
    }
    await dispatch();
    expect(launches()).toHaveLength(1);
    // The umbrella ends its turn; one outside session finishes. Nothing but the dispatcher is left to start the child.
    await store.updateAgentRunState(parent.id, { state: "finished", now: ++tick });
    await store.updateAgentRunState(outsiders[0]?.id ?? "", { state: "finished", now: ++tick });
    await dispatch();
    expect(launches()).toHaveLength(2);
    expect(launches()[1]?.args.workspaceStrategy).toMatchObject({ branch: expect.stringContaining("bitig/") as unknown });
    expect((await store.getAgentRunChild(parent.id, second.id))?.state).toBe("running");
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("waiting_subagent");
    expect((await queues.listEntries(queued.id))[1]?.state).toBe("running");
    await dispatch();
    expect(launches()).toHaveLength(2);
  });

  it("does not count a waiting umbrella or a child's own umbrella against the host cap", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const parent = await task("UMB");
    const child = await storage.saveTask({ projectId: parent.projectId, title: "child", parentId: parent.id });
    await queue([child], parent.id);
    await dispatch();
    const umbrellaRun = await store.getAgentRunByTaskId(parent.id);
    if (!umbrellaRun) throw new Error("Expected umbrella run");
    await store.updateAgentRunGitMetadata(parent.id, umbrellaRun.id, umbrellaRun.threadId,
      { branch: "bitig/UMB-1", headSha: "a".repeat(40), worktreePath: "/tmp/umb", dirty: false }, ++tick);
    // The working umbrella fills the only slot, yet its own child may take it.
    const started = await launchTaskInT3(deps, { taskRef: child.id, parentTaskRef: parent.id, workspaceStrategy: "worktree" });
    expect(started.run.state).toBe("working");
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("waiting_subagent");
  });

  it("persists offline launches as ready and drains exactly once after reconnection", async () => {
    const candidate = await task("OFF");
    const queued = await queue([candidate]);
    offline = true;
    await dispatch();
    expect((await store.getAgentRunByTaskId(candidate.id))?.state).toBe("queued");
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("ready");
    await dispatch();
    offline = false;
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(launches()).toHaveLength(1);
  });

  it("does not deliver an offline launch while paused; resumes without a duplicate", async () => {
    const candidate = await task("PAU");
    const queued = await queue([candidate]);
    offline = true;
    await dispatch();
    await queues.transitionQueue(queued.id, "paused", ++tick);
    offline = false;
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(launches()).toHaveLength(0);
    await queues.transitionQueue(queued.id, "active", ++tick);
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(launches()).toHaveLength(1);
  });

  it("isolates failures, leaves dependents waiting, and allows an explicit fresh retry", async () => {
    const failed = await task("BAD");
    const waiting = await task("WAIT");
    const unrelated = await task("GOOD");
    await storage.updateTask(waiting.id, { dependsOn: [failed.id] });
    const queued = await queue([failed, waiting, unrelated]);
    await dispatch();
    await store.updateAgentRunState(failed.id, { state: "failed", now: ++tick });
    await dispatch();
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["failed", "waiting", "running"]);
    const retry = await queues.addEntry({ id: defaultIdGenerator(), queueId: queued.id, taskId: failed.id, lane: failed.projectId, position: 3, now: ++tick });
    await dispatch();
    expect(launches().at(-1)?.args.clientRequestId).toBe(`wq:${retry.id}`);
  });

  it("keeps a session that paused mid-task running, not failed, and clears the pause when it resumes", async () => {
    const paused = await task("ASK");
    const queued = await queue([paused]);
    await dispatch();
    await store.updateAgentRunState(paused.id, { state: "finished", now: ++tick });
    await dispatch();
    let [entry] = await queues.listEntries(queued.id);
    expect(entry?.state).toBe("running");
    expect(entry?.waitingReason).toContain("Waiting on you");
    await store.updateAgentRunState(paused.id, { state: "working", now: ++tick });
    await dispatch();
    [entry] = await queues.listEntries(queued.id);
    expect(entry?.state).toBe("running");
    expect(entry?.waitingReason ?? null).toBeNull();
  });

  it("recovers a failed latest entry whose task was finished or whose session is working again", async () => {
    const done = await task("DONE");
    const revived = await task("BACK");
    const queued = await queue([done, revived]);
    await dispatch();
    for (const candidate of [done, revived]) await store.updateAgentRunState(candidate.id, { state: "failed", now: ++tick });
    await dispatch();
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["failed", "failed"]);
    await storage.completeTask(done.id);
    await store.updateAgentRunState(revived.id, { state: "working", now: ++tick });
    await dispatch();
    const states = (await queues.listEntries(queued.id)).map((entry) => entry.state);
    expect(states[0]).toMatch(/merged|done/);
    expect(states[1]).toBe("running");
  });

  it("lets an umbrella stop waiting on a child session that paused mid-task", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const queued = await queue([first], parent.id);
    await dispatch();
    const umbrellaRun = await store.getAgentRunByTaskId(parent.id);
    if (!umbrellaRun) throw new Error("Expected umbrella run");
    await store.updateAgentRunGitMetadata(parent.id, umbrellaRun.id, umbrellaRun.threadId,
      { branch: "bitig/UMB-1", headSha: "a".repeat(40), worktreePath: "/tmp/umb", dirty: false }, ++tick);
    await store.updateAgentRunState(parent.id, { state: "finished", now: ++tick });
    await dispatch();
    expect((await store.getAgentRunChild(parent.id, first.id))?.state).toBe("running");
    // The child asks a question in a comment and ends its turn before its task is done.
    await storage.updateTask(first.id, { status: "in_progress" });
    await store.updateAgentRunState(first.id, { state: "finished", now: ++tick });
    await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, actor: "test" });
    expect((await store.getAgentRunChild(parent.id, first.id))?.state).toBe("needs_human");
    await dispatch();
    const [entry] = await queues.listEntries(queued.id);
    expect(entry?.state).toBe("running");
    expect(entry?.waitingReason).toContain("Waiting on you");
  });

  it("finishes a queue whose failed attempt was retried after the task got done outside the queue", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const queued = await queue([first], parent.id);
    await dispatch();
    const [original] = await queues.listEntries(queued.id);
    if (!original) throw new Error("Expected an entry");
    await queues.transitionEntry(original.id, { to: "running", now: ++tick });
    await queues.transitionEntry(original.id, { to: "failed", waitingReason: "Run ended before the task was completed", now: ++tick });
    const retry = await queues.addEntry({ id: defaultIdGenerator(), queueId: queued.id, taskId: first.id, lane: first.projectId,
      position: 1, umbrellaTaskId: parent.id, now: ++tick });
    await queues.transitionEntry(retry.id, { to: "skipped", waitingReason: "Task is done", now: ++tick });
    // The child finished without a reported merge, and the umbrella task is done.
    await storage.completeTask(first.id);
    await storage.completeTask(parent.id);
    await dispatch();
    expect((await queues.listEntries(queued.id)).map((entry) => entry.state)).toEqual(["done", "skipped"]);
    expect((await queues.getQueue(queued.id))?.state).toBe("done");
  });

  it("delivers a person's comment to a session whose queue entry failed", async () => {
    const candidate = await task("MSG");
    const queued = await queue([candidate]);
    await dispatch();
    await store.updateAgentRunState(candidate.id, { state: "failed", now: ++tick });
    await dispatch();
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("failed");
    await store.requests.enqueue({ id: defaultIdGenerator(), hostId: HOST_ID, taskId: candidate.id, kind: "message",
      payload: JSON.stringify({ hostId: HOST_ID, prompt: "approved, go ahead", clientRequestId: "c1:r1", taskLabel: "MSG-1" }), now: ++tick });
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(calls.some((call) => call.name === "t3_thread_send")).toBe(true);
  });

  it.each(["archived", "approval", "parent", "dependency"])("rechecks %s edits immediately before offline delivery", async (edit) => {
    const candidate = await task("EDIT");
    await queue([candidate]);
    offline = true;
    await dispatch();
    if (edit === "archived") await storage.updateTask(candidate.id, { status: "archived" });
    if (edit === "approval") await storage.updateTask(candidate.id, { pendingApproval: true });
    if (edit === "dependency") {
      const dependency = await task("DEP");
      await storage.updateTask(candidate.id, { dependsOn: [dependency.id] });
    }
    if (edit === "parent") {
      const parent = await storage.saveTask({ projectId: candidate.projectId, title: "new parent" });
      await storage.updateTask(candidate.id, { parentId: parent.id });
    }
    offline = false;
    await dispatchQueuedTaskT3Run(deps, candidate.id);
    expect(launches()).toHaveLength(0);
  });

  it("pauses a queue when T3 sign-in expires", async () => {
    const candidate = await task("EXP");
    const queued = await queue([candidate]);
    tick += HOUR_MS;
    await dispatch();
    expect((await queues.getQueue(queued.id))?.state).toBe("paused");
    expect(launches()).toHaveLength(0);
  });

  it("waits on provider health instead of holding a host, only waiting when every provider at the level is unavailable (#BIT-300)", async () => {
    const limitUntil = Date.UTC(2026, 10, 16, 18, 0);
    await store.providerFailover.saveHostProviderOrder(HOST_ID, ["claudeAgent", "codex"], tick);
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "codex", model: "gpt-codex-max", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID, providerInstanceId: "claudeAgent", status: "limited", untilSource: "parsed", until: limitUntil, now: tick,
    });

    // Claude limited on HOST_ID does NOT hold HOST_ID: another task launches on Codex instead.
    const sameHost = await task("SUB");
    const subQueue = await queues.createQueue({ id: defaultIdGenerator(), prompt: "sub", createdBy: "test", now: tick });
    await queues.addEntry({
      id: defaultIdGenerator(), queueId: subQueue.id, taskId: sameHost.id, lane: sameHost.projectId, position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" }, umbrellaTaskId: null, now: tick,
    });
    await queues.transitionQueue(subQueue.id, "active", tick);
    await dispatch();
    expect((await store.getAgentRunByTaskId(sameHost.id))?.providerInstanceId).toBe("codex");
    expect((await store.getAgentRunByTaskId(sameHost.id))?.model).toBe("gpt-codex-max");

    // Once Codex is also unavailable on HOST_ID, entries on HOST_ID wait with "All providers at limit until HH:MM",
    // while another host remains unaffected.
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID, providerInstanceId: "codex", status: "limited", untilSource: "parsed", until: limitUntil, now: tick,
    });
    const blocked = await task("HELD");
    const heldQueue = await queues.createQueue({ id: defaultIdGenerator(), prompt: "held", createdBy: "test", now: tick });
    await queues.addEntry({
      id: defaultIdGenerator(), queueId: heldQueue.id, taskId: blocked.id, lane: blocked.projectId, position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" }, umbrellaTaskId: null, now: tick,
    });
    await queues.transitionQueue(heldQueue.id, "active", tick);

    await host(SECOND_HOST_ID);
    const otherHost = await task("FREE", SECOND_HOST_ID);
    await queue([otherHost]);

    await dispatch();
    expect(launches()).toHaveLength(2);
    expect((await queues.listEntries(heldQueue.id))[0]?.state).toBe("waiting");
    expect((await queues.listEntries(heldQueue.id))[0]?.waitingReason).toBe("All providers at limit until 18:00");
    expect(await store.getAgentRunByTaskId(blocked.id)).toBeUndefined();
    expect((await store.getAgentRunByTaskId(otherHost.id))?.state).toBe("working");
  });

  it("pauses only an umbrella lane needing human help", async () => {
    const parent = await task("UMB");
    const child = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child" });
    const other = await task("OTHER");
    await queue([child], parent.id);
    await queue([other]);
    await storage.updateTask(parent.id, { needsHuman: "merge conflict" });
    await dispatch();
    expect(launches()).toHaveLength(1);
    expect(await store.getAgentRunByTaskId(parent.id)).toBeUndefined();
  });

  it("cancels running work without deleting branches and detaches never-started children", async () => {
    const running = await task("RUN");
    const queued = await queue([running]);
    await dispatch();
    await queues.transitionQueue(queued.id, "cancelled", ++tick);
    await dispatch();
    expect((await store.getAgentRunByTaskId(running.id))?.state).toBe("stopped");
    expect((await queues.listEntries(queued.id))[0]?.state).toBe("cancelled");
    expect(calls.some((call) => call.name === "t3_thread_interrupt")).toBe(true);
    expect(calls.some((call) => /delete|remove/.test(call.name))).toBe(false);
    const parent = await task("UMB");
    const child = await storage.saveTask({ projectId: parent.projectId, title: "child", parentId: parent.id });
    const untouched = await queue([child], parent.id);
    await queues.transitionQueue(untouched.id, "cancelled", ++tick);
    await dispatch();
    expect((await storage.getTask(child.id))?.parentId).toBeUndefined();
  });

  it("recovers a slot reserved before a Worker interruption", async () => {
    const candidate = await task("REC");
    await queue([candidate]);
    const reservation = await reserveWorkQueueLaunch(deps, candidate.id);
    await dispatch();
    expect((await store.getAgentRunByTaskId(candidate.id))?.id).toBe(reservation?.runId);
    expect(launches()).toHaveLength(1);
  });

  it("stops a running queue umbrella after a REST cancel already closed every entry", async () => {
    const parent = await task("UMB");
    const first = await storage.saveTask({ projectId: parent.projectId, title: "first", parentId: parent.id });
    const second = await storage.saveTask({ projectId: parent.projectId, title: "second", parentId: parent.id });
    const queued = await queue([first, second], parent.id);
    await dispatch();
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("working");
    // The REST cancel route cancels unstarted entries itself and leaves running work to the dispatcher.
    await queues.transitionQueue(queued.id, "cancelled", ++tick);
    for (const entry of await queues.listEntries(queued.id)) {
      await queues.transitionEntry(entry.id, { to: "cancelled", waitingReason: "Queue cancelled", now: tick });
    }
    expect(await hasWorkQueuesNeedingDispatch({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID })).toBe(true);
    await dispatch();
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("stopped");
    expect(await hasWorkQueuesNeedingDispatch({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID })).toBe(false);
  });

  it("releases a stale reservation so it no longer holds the host slot", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const abandoned = await task("ABN");
    const abandonedQueue = await queue([abandoned]);
    await reserveWorkQueueLaunch(deps, abandoned.id);
    const [entry] = await queues.listEntries(abandonedQueue.id);
    if (!entry) throw new Error("Expected an entry");
    await queues.transitionEntry(entry.id, { to: "skipped", waitingReason: "Skipped by a person", now: tick });
    const next = await task("NEXT");
    await queue([next]);
    await dispatch();
    expect(launches()).toHaveLength(0);
    tick += 11 * 60 * 1000;
    await dispatch();
    expect((await store.getAgentRunByTaskId(abandoned.id))?.state).toBe("failed");
    expect(launches()).toHaveLength(1);
    expect((await store.getAgentRunByTaskId(next.id))?.state).toBe("working");
  });

  it("dispatches after mutating, successful API and MCP requests only", () => {
    expect(shouldDispatchWorkQueuesAfter("POST", "/api/work-queue", 201)).toBe(true);
    expect(shouldDispatchWorkQueuesAfter("POST", "/mcp", 200)).toBe(true);
    expect(shouldDispatchWorkQueuesAfter("GET", "/api/work-queues", 200)).toBe(false);
    expect(shouldDispatchWorkQueuesAfter("POST", "/api/work-queue", 409)).toBe(false);
    expect(shouldDispatchWorkQueuesAfter("POST", "/f/form", 200)).toBe(false);
  });

  it("honours queue gates even when a caller launches directly", async () => {
    const candidate = await task("DIRECT");
    const queued = await queue([candidate]);
    await queues.transitionQueue(queued.id, "paused", ++tick);
    await expect(launchTaskInT3(deps, { taskRef: candidate.id })).rejects.toThrow("paused");
    expect(launches()).toHaveLength(0);
  });

  it("marks a running queue entry Waiting on you when a run has a pending interactive question, and clears it on resume (#BIT-255)", async () => {
    const candidate = await task("ASK");
    const queued = await queue([candidate]);
    await dispatch();

    // T3 asks an interactive question and sync sets needsHuman + waiting_for_approval.
    await store.updateAgentRunState(candidate.id, { state: "waiting_for_approval", now: ++tick });
    await storage.updateTask(candidate.id, { needsHuman: "Scope: Include migration?" }, { actor: "bitig" });
    await dispatch();

    const [waitingEntry] = await queues.listEntries(queued.id);
    expect(waitingEntry?.state).toBe("running");
    expect(waitingEntry?.waitingReason).toBe("Waiting on you: Scope: Include migration?");

    // Answering in Bitig clears needsHuman and resumes working.
    await store.updateAgentRunState(candidate.id, { state: "working", now: ++tick });
    await storage.updateTask(candidate.id, { needsHuman: null }, { actor: "you" });
    await dispatch();

    const [resumedEntry] = await queues.listEntries(queued.id);
    expect(resumedEntry?.state).toBe("running");
    expect(resumedEntry?.waitingReason).toBeNull();
  });

  it("gates work-queue dispatch, umbrella children, and queued delivery on provider availability (#BIT-295)", async () => {
    const limitUntil = tick + 10 * 60 * 1000;
    await store.providerFailover.saveHostProviderOrder(HOST_ID, ["claudeAgent", "codex"], tick);
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "codex", model: "gpt-codex-max", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID, providerInstanceId: "claudeAgent", status: "limited", untilSource: "parsed", until: limitUntil, now: tick,
    });

    // 1. Work-queue entry resolved to limited Claude launches on confirmed Codex instead.
    const wqSub = await task("WQSUB");
    const subQueue = await queues.createQueue({ id: defaultIdGenerator(), prompt: "sub", createdBy: "test", now: tick });
    await queues.addEntry({
      id: defaultIdGenerator(), queueId: subQueue.id, taskId: wqSub.id, lane: wqSub.projectId, position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" }, umbrellaTaskId: null, now: tick,
    });
    await queues.transitionQueue(subQueue.id, "active", tick);
    await dispatch();
    expect((await store.getAgentRunByTaskId(wqSub.id))?.providerInstanceId).toBe("codex");
    expect((await store.getAgentRunByTaskId(wqSub.id))?.model).toBe("gpt-codex-max");

    // 2. Umbrella child launch substitutes Codex while Codex is free, then skips as blocked when both are limited.
    const parent = await task("UMB");
    const childOne = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child 1" });
    const childTwo = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child 2" });
    await store.saveTaskRunProfile({
      taskId: childOne.id, level: "strong", touches: ["a/**"], parallelSafe: true, source: "agent", updatedBy: "test", now: tick,
    });
    await store.saveTaskRunProfile({
      taskId: childTwo.id, level: "strong", touches: ["b/**"], parallelSafe: true, source: "agent", updatedBy: "test", now: tick,
    });
    await launchTaskInT3(deps, { taskRef: parent.id, workspaceStrategy: "worktree", actor: "test" });
    const parentRun = await store.getAgentRunByTaskId(parent.id);
    if (!parentRun) throw new Error("Expected parent run");
    await store.updateAgentRunGitMetadata(
      parent.id, parentRun.id, parentRun.threadId,
      { branch: "bitig/UMB-1", headSha: "a".repeat(40), worktreePath: "/tmp/umb", dirty: false }, ++tick,
    );
    const firstBatch = await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, max: 1, actor: "test" });
    expect(firstBatch.started).toHaveLength(1);
    expect(firstBatch.started[0]?.providerInstanceId).toBe("codex");
    expect(firstBatch.started[0]?.model).toBe("gpt-codex-max");

    // Mark Codex degraded too: every provider at "strong" is now unavailable.
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID, providerInstanceId: "codex", status: "degraded", untilSource: "default", until: limitUntil, now: tick,
    });

    // Umbrella child is skipped as blocked instead of throwing.
    const blockedBatch = await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, max: 1, actor: "test" });
    expect(blockedBatch.started).toHaveLength(0);
    const skippedChild = blockedBatch.skipped.find((s) => s.taskId === childTwo.id);
    expect(skippedChild?.reason).toBe("blocked");
    expect(skippedChild?.detail).toContain("No provider has a confirmed model available");
    expect(skippedChild?.providersUnavailable).toBe(true);

    // Work-queue entry moves to waiting with "All providers at limit until HH:MM" (not failed).
    const wqBlocked = await task("WQBLK");
    const blkQueue = await queues.createQueue({ id: defaultIdGenerator(), prompt: "blk", createdBy: "test", now: tick });
    await queues.addEntry({
      id: defaultIdGenerator(), queueId: blkQueue.id, taskId: wqBlocked.id, lane: wqBlocked.projectId, position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" }, umbrellaTaskId: null, now: tick,
    });
    await queues.transitionQueue(blkQueue.id, "active", tick);
    const launchCountBeforeBlocked = launches().length;
    await dispatch();
    const [blkEntry] = await queues.listEntries(blkQueue.id);
    expect(blkEntry?.state).toBe("waiting");
    expect(blkEntry?.waitingReason).toBe(formatAllProvidersAtLimit(new Date(limitUntil).toISOString()));
    expect(launches()).toHaveLength(launchCountBeforeBlocked);

    // 3. Offline queued launch re-checks availability at delivery and stays queued while all providers are limited.
    const queuedTask = await task("QDEL");
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID, providerInstanceId: "codex", status: "degraded", untilSource: "default", until: tick - 1, now: tick,
    });
    offline = true;
    const queuedResult = await launchTaskInT3(deps, {
      taskRef: queuedTask.id, providerInstanceId: "claudeAgent", model: "claude-opus", actor: "test",
    });
    expect(queuedResult.run.state).toBe("queued");
    // Now Codex hits its limit before the host reconnects.
    await store.providerFailover.recordProviderHealth({
      hostId: HOST_ID, providerInstanceId: "codex", status: "degraded", untilSource: "default", until: limitUntil, now: tick,
    });
    offline = false;
    const countBeforeDelivery = launches().length;
    await dispatchQueuedTaskT3Run(deps, queuedTask.id);
    expect(launches()).toHaveLength(countBeforeDelivery);
    expect((await store.getAgentRunByTaskId(queuedTask.id))?.state).toBe("queued");

    // Once the health window passes, delivery succeeds without re-queueing.
    tick = limitUntil + 1;
    await dispatchQueuedTaskT3Run(deps, queuedTask.id);
    expect(launches()).toHaveLength(countBeforeDelivery + 1);
    expect((await store.getAgentRunByTaskId(queuedTask.id))?.state).toBe("working");
  });

  it("classifies launch usage limits via classifyRunStop, records provider_health, and immediately substitutes or waits (#BIT-300)", async () => {
    await store.providerFailover.saveHostProviderOrder(HOST_ID, ["claudeAgent", "codex"], tick);
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "codex", model: "gpt-codex-max", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });

    // Claude fails at launch with a usage limit; dispatcher records Claude limited and retries onto Codex.
    onToolCall = (name, args) => {
      const modelSelection = args.modelSelection as { instanceId?: string } | undefined;
      if (name === "t3_thread_launch" && modelSelection?.instanceId === "claudeAgent") {
        return { isError: true, text: "You've hit your limit · resets 6pm" };
      }
      return undefined;
    };
    const subTask = await task("LSUB");
    const subQueue = await queues.createQueue({ id: defaultIdGenerator(), prompt: "lsub", createdBy: "test", now: tick });
    await queues.addEntry({
      id: defaultIdGenerator(), queueId: subQueue.id, taskId: subTask.id, lane: subTask.projectId, position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" }, umbrellaTaskId: null, now: tick,
    });
    await queues.transitionQueue(subQueue.id, "active", tick);
    await dispatch();

    const subRun = await store.getAgentRunByTaskId(subTask.id);
    expect(subRun?.state).toBe("working");
    expect(subRun?.providerInstanceId).toBe("codex");
    expect(subRun?.model).toBe("gpt-codex-max");
    const health = await store.providerFailover.listActiveProviderHealth(HOST_ID, tick);
    expect(health.map((row) => row.providerInstanceId)).toEqual(["claudeAgent"]);

    // When Codex also fails with a usage limit at launch, the entry waits with "All providers at limit until HH:MM".
    onToolCall = (name) => {
      if (name === "t3_thread_launch") {
        return { isError: true, text: "Codex usage_limit_exceeded; try again in 3h" };
      }
      return undefined;
    };
    const bothTask = await task("LBOTH");
    const bothQueue = await queues.createQueue({ id: defaultIdGenerator(), prompt: "lboth", createdBy: "test", now: tick });
    await queues.addEntry({
      id: defaultIdGenerator(), queueId: bothQueue.id, taskId: bothTask.id, lane: bothTask.projectId, position: 0,
      resolvedSelection: { providerInstanceId: "claudeAgent", model: "claude-opus" }, umbrellaTaskId: null, now: tick,
    });
    await queues.transitionQueue(bothQueue.id, "active", tick);
    await dispatch();

    const [bothEntry] = await queues.listEntries(bothQueue.id);
    expect(bothEntry?.state).toBe("waiting");
    expect(bothEntry?.waitingReason).toBe("All providers at limit until 15:00");

    // Sign-in expiry classified via classifyRunStop pauses the queue.
    onToolCall = (name) => {
      if (name === "t3_thread_launch") {
        return { isError: true, text: "HTTP 401 unauthorized: token expired" };
      }
      return undefined;
    };
    const signInTask = await task("LAUTH");
    const signInQueue = await queue([signInTask]);
    await dispatch();
    expect((await queues.getQueue(signInQueue.id))?.state).toBe("paused");
  });

  it("protects limited runs from reservation overwrite, keeps paused limited runs out of host cap, and counts active leases (#BIT-300)", async () => {
    await queues.setHostMaxParallelRuns(HOST_ID, 1);
    const resumeAt = Date.UTC(2026, 10, 16, 15, 0);
    const pausedTask = await task("PAUSED");
    const initialPaused = await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: pausedTask.id,
      hostId: HOST_ID,
      t3ProjectId: "project-PAUSED",
      threadId: "thread-paused",
      state: "working",
      providerInstanceId: "claudeAgent",
      model: "claude-opus",
      startedAt: tick - 60_000,
      updatedAt: tick,
    });
    await store.claimAgentRunFailover(
      initialPaused,
      {
        state: "limited",
        resumeAt: new Date(resumeAt).toISOString(),
        providerHistory: [
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus",
            levelKey: "strong",
            startedAt: new Date(tick - 60_000).toISOString(),
            leftAt: new Date(tick).toISOString(),
            leftReason: "usage_limit",
          },
        ],
      },
      tick,
    );

    // A queue entry created AFTER the paused run started must NOT overwrite the `limited` run.
    tick += 1_000;
    const pausedQueue = await queue([pausedTask]);
    await expect(reserveWorkQueueLaunch(deps, pausedTask.id)).rejects.toBeInstanceOf(WorkQueueHeldError);
    expect((await store.getAgentRunByTaskId(pausedTask.id))?.threadId).toBe("thread-paused");
    expect((await store.getAgentRunByTaskId(pausedTask.id))?.state).toBe("limited");

    // Because `pausedTask` is paused (no `leasing: true`), it holds NO host slot — another task
    // on the same host with cap = 1 still launches.
    const siblingTask = await task("FREE");
    const siblingQueue = await queue([siblingTask]);
    await dispatch();
    expect((await store.getAgentRunByTaskId(siblingTask.id))?.state).toBe("working");
    expect((await queues.listEntries(siblingQueue.id))[0]?.state).toBe("running");
    expect((await queues.listEntries(pausedQueue.id))[0]?.state).toBe("waiting");
    expect((await queues.listEntries(pausedQueue.id))[0]?.waitingReason).toBe("All providers at limit until 15:00");

    // Finish siblingTask, then give pausedTask an active failover continuation lease (`leasing: true` & `resumeAt > now`).
    await store.updateAgentRunState(siblingTask.id, { state: "finished", now: ++tick });
    const pausedRun = await store.getAgentRunByTaskId(pausedTask.id);
    if (!pausedRun) throw new Error("Expected paused run");
    const leaseUntil = tick + 60_000;
    await store.claimAgentRunFailover(
      pausedRun,
      {
        state: "limited",
        resumeAt: new Date(leaseUntil).toISOString(),
        providerHistory: [
          ...(pausedRun.providerHistory ?? []),
          {
            providerInstanceId: "codex",
            model: "gpt-codex-max",
            levelKey: "strong",
            startedAt: new Date(tick).toISOString(),
            leasing: true,
          },
        ],
      },
      tick,
    );

    // While the continuation lease is active, another task on the same cap=1 host cannot reserve the slot.
    const contender = await task("CONTEND");
    await queue([contender]);
    await expect(reserveWorkQueueLaunch(deps, contender.id)).rejects.toBeInstanceOf(WorkQueueCapReachedError);

    // Once the lease expires (`resumeAt <= now`), the slot is free again.
    tick = leaseUntil + 1;
    const reservation = await reserveWorkQueueLaunch(deps, contender.id);
    expect(reservation?.runId).toBeDefined();
    expect((await store.getAgentRunByTaskId(contender.id))?.hostId).toBe(HOST_ID);
  });

  it("shows and clears the waiting reason when a running queue entry transitions to limited and resumes (#BIT-300)", async () => {
    const candidate = await task("LIMRUN");
    const queued = await queue([candidate]);
    await dispatch();
    const run = await store.getAgentRunByTaskId(candidate.id);
    if (!run) throw new Error("Expected run");

    const resumeAt = Date.UTC(2026, 10, 16, 16, 30);
    const paused = await store.claimAgentRunFailover(
      run,
      {
        state: "limited",
        resumeAt: new Date(resumeAt).toISOString(),
        providerHistory: [
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus",
            levelKey: "strong",
            startedAt: run.startedAt,
            leftAt: new Date(++tick).toISOString(),
            leftReason: "usage_limit",
          },
        ],
      },
      tick,
    );
    if (!paused) throw new Error("Expected paused run");
    await dispatch();
    const [pausedEntry] = await queues.listEntries(queued.id);
    expect(pausedEntry?.state).toBe("running");
    expect(pausedEntry?.waitingReason).toBe("All providers at limit until 16:30");

    await store.claimAgentRunFailover(paused, { state: "working", resumeAt: null }, ++tick);
    await dispatch();
    const [resumedEntry] = await queues.listEntries(queued.id);
    expect(resumedEntry?.state).toBe("running");
    expect(resumedEntry?.waitingReason).toBeNull();
  });

  it("keeps umbrella waiting when a child fails over or pauses as limited and never hands it back as failed (#BIT-300)", async () => {
    await store.providerFailover.saveHostProviderOrder(HOST_ID, ["claudeAgent", "codex"], tick);
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });
    await store.providerFailover.setModelLevel({
      hostId: HOST_ID, providerInstanceId: "codex", model: "gpt-codex-max", levelKey: "strong", rank: 0, status: "confirmed", source: "manual", now: tick,
    });

    const parent = await task("UMBF");
    const childOne = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child failover" });
    const childTwo = await storage.saveTask({ projectId: parent.projectId, parentId: parent.id, title: "child done" });
    await store.saveTaskRunProfile({
      taskId: childOne.id, level: "strong", touches: ["a/**"], parallelSafe: true, source: "agent", updatedBy: "test", now: tick,
    });
    await store.saveTaskRunProfile({
      taskId: childTwo.id, level: "strong", touches: ["b/**"], parallelSafe: true, source: "agent", updatedBy: "test", now: tick,
    });
    await launchTaskInT3(deps, { taskRef: parent.id, workspaceStrategy: "worktree", actor: "test" });
    const parentRun = await store.getAgentRunByTaskId(parent.id);
    if (!parentRun) throw new Error("Expected parent run");
    await store.updateAgentRunGitMetadata(
      parent.id, parentRun.id, parentRun.threadId,
      { branch: "bitig/UMBF-1", headSha: "a".repeat(40), worktreePath: "/tmp/umbf", dirty: false }, ++tick,
    );
    const batch = await startReadyChildrenInT3(deps, { parentTaskRef: parent.id, max: 2, actor: "test" });
    expect(batch.started).toHaveLength(2);
    const runOne = await store.getAgentRunByTaskId(childOne.id);
    const runTwo = await store.getAgentRunByTaskId(childTwo.id);
    if (!runOne || !runTwo) throw new Error("Expected child runs");

    // 1. childOne stops on Claude usage limit -> fails over in place to Codex; umbrella must stay waiting_subagent.
    const claudeLimitText = "Claude usage limit reached. This turn is paused until the limit resets in 2h.";
    onToolCall = (name, args) => {
      if (name === "t3_thread_list") {
        return {
          payload: {
            threads: [
              { threadId: parentRun.threadId, status: "idle" },
              { threadId: runOne.threadId, status: "failed" },
              { threadId: runTwo.threadId, status: "running" },
            ],
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === parentRun.threadId) {
        return {
          payload: {
            thread: { id: parentRun.threadId, status: "idle" },
            items: [],
            hasMore: false,
            totalCount: 0,
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === runOne.threadId) {
        return {
          payload: {
            thread: { id: runOne.threadId, status: "failed" },
            items: [{ type: "error", text: claudeLimitText }],
            hasMore: false,
            totalCount: 1,
          },
        };
      }
      return undefined;
    };

    await listT3RunsLive(deps);

    const afterFailover = await store.getAgentRunByTaskId(childOne.id);
    expect(afterFailover?.state).toBe("working");
    expect(afterFailover?.providerInstanceId).toBe("codex");
    expect((await store.listAgentRunChildren(parent.id)).find((c) => c.childTaskId === childOne.id)?.state).toBe("running");
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("waiting_subagent");
    expect(calls.filter((call) => call.name === "t3_thread_send" && call.args.threadId === parentRun.threadId)).toHaveLength(0);

    // 2. Now childOne hits a Codex usage limit too (all providers unavailable) -> pauses as `limited`.
    // Meanwhile childTwo completes. Because childOne is still active (`limited`), the umbrella must NOT be resumed!
    await storage.completeTask(childTwo.id);
    const codexLimitText = "Codex usage_limit_exceeded; try again in 3h";
    onToolCall = (name, args) => {
      if (name === "t3_thread_list") {
        return {
          payload: {
            threads: [
              { threadId: parentRun.threadId, status: "idle" },
              { threadId: runOne.threadId, status: "failed" },
              { threadId: runTwo.threadId, status: "idle" },
            ],
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === parentRun.threadId) {
        return {
          payload: {
            thread: { id: parentRun.threadId, status: "idle" },
            items: [],
            hasMore: false,
            totalCount: 0,
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === runTwo.threadId) {
        return {
          payload: {
            thread: { id: runTwo.threadId, status: "idle" },
            items: [],
            hasMore: false,
            totalCount: 0,
          },
        };
      }
      if (name === "t3_thread_read" && args.threadId === runOne.threadId) {
        return {
          payload: {
            thread: { id: runOne.threadId, status: "failed" },
            items: [{ type: "error", text: codexLimitText }],
            hasMore: false,
            totalCount: 1,
          },
        };
      }
      return undefined;
    };

    await listT3RunsLive(deps);
    expect(await handBackCompletedChildTask(deps, childTwo.id)).toBe(0);

    const pausedChild = await store.getAgentRunByTaskId(childOne.id);
    expect(pausedChild?.state).toBe("limited");
    const children = await store.listAgentRunChildren(parent.id);
    expect(children.find((c) => c.childTaskId === childOne.id)?.state).toBe("running");
    expect(children.find((c) => c.childTaskId === childTwo.id)?.state).toBe("done");
    expect((await store.getAgentRunByTaskId(parent.id))?.state).toBe("waiting_subagent");
    expect(calls.filter((call) => call.name === "t3_thread_send" && call.args.threadId === parentRun.threadId)).toHaveLength(0);
  });

  it("formats provider-wait labels and classifies launch errors without regexes (#BIT-300)", () => {
    expect(formatAllProvidersAtLimit("2026-12-03T15:05:00.000Z")).toBe("All providers at limit until 15:05");
    expect(formatAllProvidersAtLimit(undefined)).toBe("All providers at limit");
    expect(formatAllProvidersAtLimit("not-a-date")).toBe("All providers at limit");
    expect(classifyLaunchError("You've hit your limit · resets 3pm", undefined, new Date(NOW)).class).toBe("usage_limit");
    expect(classifyLaunchError("HTTP 401 unauthorized", { providerInstanceId: "claudeAgent", model: "claude-opus" }, new Date(NOW)).class).toBe("provider_sign_in");
    expect(classifyLaunchError("Some unrelated launch failure", undefined, new Date(NOW)).class).toBe("unknown");
  });
});
