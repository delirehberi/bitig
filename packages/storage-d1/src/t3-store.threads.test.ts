import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultIdGenerator } from "@bitig/core";
import { T3D1Store } from "./t3-store";
import {
  LATER,
  OTHER_PROJECT_ID,
  PROJECT_ID,
  STARTED_AT,
  setupProjectThreads,
  threadInput,
} from "./test-helpers/t3-store-fixtures";

describe("T3D1Store project threads (BIT-127)", () => {
  beforeEach(setupProjectThreads);

  it("saves a thread with its model selection and reads it back", async () => {
    const store = new T3D1Store(env.DB);
    const saved = await store.saveProjectThread(
      threadInput({
        link: "https://t3.example/thread-1",
        selection: {
          providerInstanceId: "claudeAgent",
          model: "claude-opus-5-5",
          options: [{ id: "effort", value: "high" }],
        },
      }),
    );
    expect(saved).toMatchObject({
      projectId: PROJECT_ID,
      hostId: "host-1",
      threadId: "thread-1",
      title: "Check environment",
      link: "https://t3.example/thread-1",
      model: "claude-opus-5-5",
      providerInstanceId: "claudeAgent",
      modelOptions: [{ id: "effort", value: "high" }],
      workspaceStrategy: "root",
      mode: "work",
      startedBy: "you",
      startedAt: "2026-11-03T10:00:00.000Z",
    });
    expect(await store.getProjectThread(PROJECT_ID, "thread-1")).toEqual(saved);
  });

  it("stores a distilled summary and clears the pending request when the reply is captured (BIT-276)", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveProjectThread(threadInput());
    const requested = await store.updateProjectThread(PROJECT_ID, "thread-1", {
      distillRequestedAt: LATER,
      distillArchiveRequested: true,
    });
    expect(requested).toMatchObject({
      distillRequestedAt: "2026-11-03T11:00:00.000Z",
      distillArchiveRequested: true,
    });
    expect(requested).not.toHaveProperty("distilledAt");

    const distilled = await store.updateProjectThread(PROJECT_ID, "thread-1", {
      distillSummary: "Use D1 for the first release.",
      distilledAt: LATER,
      distillRequestedAt: null,
      distillArchiveRequested: false,
    });
    expect(distilled).toMatchObject({
      distillSummary: "Use D1 for the first release.",
      distilledAt: "2026-11-03T11:00:00.000Z",
    });
    expect(distilled).not.toHaveProperty("distillRequestedAt");
    expect(distilled).not.toHaveProperty("distillArchiveRequested");
  });

  it("lists decision notes newest first, scoped to the project, and honours the limit (BIT-276)", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveDecisionNote({
      id: "note-old",
      projectId: PROJECT_ID,
      sourceThreadId: "t-1",
      body: "- old",
      createdAt: STARTED_AT,
    });
    await store.saveDecisionNote({
      id: "note-new",
      projectId: PROJECT_ID,
      sourceThreadId: "t-2",
      body: "- new",
      createdAt: LATER,
    });
    await store.saveDecisionNote({
      id: "note-other",
      projectId: OTHER_PROJECT_ID,
      sourceThreadId: "t-3",
      body: "- other",
      createdAt: LATER,
    });

    expect((await store.listDecisionNotes(PROJECT_ID, 5)).map((note) => note.id)).toEqual(["note-new", "note-old"]);
    expect((await store.listDecisionNotes(PROJECT_ID, 1)).map((note) => note.id)).toEqual(["note-new"]);
  });

  it("persists planning mode and defaults omitted mode to work (BIT-270)", async () => {
    const store = new T3D1Store(env.DB);
    const planning = await store.saveProjectThread(
      threadInput({ threadId: "thread-plan", title: "Plan Q4", mode: "planning" }),
    );
    const work = await store.saveProjectThread(threadInput({ threadId: "thread-work", title: "Run build" }));
    expect(planning.mode).toBe("planning");
    expect(work.mode).toBe("work");
    expect((await store.getProjectThread(PROJECT_ID, "thread-plan"))?.mode).toBe("planning");
    expect((await store.getProjectThread(PROJECT_ID, "thread-work"))?.mode).toBe("work");
  });

  it("requires a host for colliding IDs and only mutates that host's record", async () => {
    const store = new T3D1Store(env.DB);
    const first = await store.saveProjectThread(threadInput({ hostId: "host-a" }));
    const second = await store.saveProjectThread(threadInput({ hostId: "host-b" }));
    await expect(store.getProjectThread(PROJECT_ID, "thread-1")).rejects.toThrow("multiple hosts");
    await expect(store.deleteProjectThread(PROJECT_ID, "thread-1")).rejects.toThrow("multiple hosts");
    await store.updateProjectThreadState(PROJECT_ID, "thread-1", { hostId: "host-a", state: "finished" });
    expect((await store.getProjectThread(PROJECT_ID, "thread-1", "host-a"))?.state).toBe("finished");
    expect(await store.getProjectThread(PROJECT_ID, "thread-1", "host-b")).toEqual(second);
    expect(await store.deleteProjectThread(PROJECT_ID, "thread-1", "host-a")).toBe(true);
    expect((await store.listProjectThreads(PROJECT_ID)).map((thread) => thread.id)).toEqual([second.id]);
    expect(first.id).not.toBe(second.id);
  });

  it("does not expose or mutate another organisation's project threads", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveProjectThread(threadInput());
    const foreign = new T3D1Store(env.DB, defaultIdGenerator());
    expect(await foreign.getProjectThread(PROJECT_ID, "thread-1", "host-1")).toBeUndefined();
    expect(await foreign.listProjectThreads(PROJECT_ID)).toEqual([]);
    expect(await foreign.deleteProjectThread(PROJECT_ID, "thread-1", "host-1")).toBe(false);
    expect(
      await foreign.updateProjectThreadModel(PROJECT_ID, "thread-1", {
        hostId: "host-1",
        selection: { providerInstanceId: "other", model: "other" },
      }),
    ).toBeUndefined();
    expect(await store.getProjectThread(PROJECT_ID, "thread-1", "host-1")).toBeDefined();
  });

  it("keeps conversations without a project per organisation until one is assigned a project (BIT-277)", async () => {
    const store = new T3D1Store(env.DB);
    const idea = await store.saveProjectThread(threadInput({ projectId: null, threadId: "idea", mode: "planning" }));
    expect(idea).not.toHaveProperty("projectId");

    expect((await store.listProjectThreads(null)).map((t) => t.threadId)).toEqual(["idea"]);
    expect((await store.listProjectThreads()).map((t) => t.threadId)).toEqual(["idea"]);
    expect(await store.listProjectThreads(PROJECT_ID)).toEqual([]);
    expect(await store.getProjectThread(PROJECT_ID, "idea")).toBeUndefined();

    const foreign = new T3D1Store(env.DB, defaultIdGenerator());
    expect(await foreign.listProjectThreads(null)).toEqual([]);
    expect(await foreign.getProjectThread(null, "idea", "host-1")).toBeUndefined();

    const proposal = { name: "Habits", kind: "personal" as const, description: "", tasks: [] };
    await store.updateProjectThread(null, "idea", { projectProposal: proposal });
    expect((await store.getProjectThread(null, "idea"))?.projectProposal).toEqual(proposal);

    const assigned = await store.assignThreadProject(idea.id, PROJECT_ID, LATER);
    expect(assigned).toMatchObject({ id: idea.id, projectId: PROJECT_ID });
    expect(assigned).not.toHaveProperty("projectProposal");
    expect(await store.listProjectThreads(null)).toEqual([]);
    expect((await store.listProjectThreads(PROJECT_ID)).map((t) => t.threadId)).toEqual(["idea"]);
    expect(await store.assignThreadProject(idea.id, OTHER_PROJECT_ID, LATER)).toBeUndefined();
  });

  it("scopes threads to their project and lists newest first", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveProjectThread(threadInput({ threadId: "old" }));
    await store.saveProjectThread(threadInput({ threadId: "new", startedAt: LATER, updatedAt: LATER }));
    await store.saveProjectThread(threadInput({ threadId: "elsewhere", projectId: OTHER_PROJECT_ID }));

    expect((await store.listProjectThreads(PROJECT_ID)).map((t) => t.threadId)).toEqual(["new", "old"]);
    expect(await store.listProjectThreads()).toHaveLength(3);
    expect(await store.getProjectThread(PROJECT_ID, "elsewhere")).toBeUndefined();
  });

  it("rejects a second record for the same T3 thread on the same host, but allows the same threadId on a different host", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveProjectThread(threadInput({ hostId: "host-a", threadId: "shared-thread" }));
    await expect(
      store.saveProjectThread(threadInput({ hostId: "host-a", threadId: "shared-thread" })),
    ).rejects.toThrow();

    const onOtherHost = await store.saveProjectThread(
      threadInput({ projectId: OTHER_PROJECT_ID, hostId: "host-b", threadId: "shared-thread" }),
    );
    expect(onOtherHost.hostId).toBe("host-b");
    expect((await store.getProjectThread(PROJECT_ID, "shared-thread"))?.hostId).toBe("host-a");
    expect((await store.getProjectThread(OTHER_PROJECT_ID, "shared-thread"))?.hostId).toBe("host-b");
  });

  it("deletes only the requested project's thread and reports missing records", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveProjectThread(threadInput());
    await store.saveProjectThread(threadInput({ projectId: OTHER_PROJECT_ID, threadId: "other" }));
    expect(await store.deleteProjectThread(OTHER_PROJECT_ID, "thread-1")).toBe(false);
    expect(await store.deleteProjectThread(PROJECT_ID, "missing")).toBe(false);
    expect(await store.deleteProjectThread(PROJECT_ID, "thread-1")).toBe(true);
    expect(await store.deleteProjectThread(PROJECT_ID, "thread-1")).toBe(false);
    expect(await store.listProjectThreads(PROJECT_ID)).toEqual([]);
    expect(await store.listProjectThreads(OTHER_PROJECT_ID)).toHaveLength(1);
  });

  it("updates state and keeps the link when none is given", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveProjectThread(threadInput({ link: "https://t3.example/a" }));
    const updated = await store.updateProjectThreadState(PROJECT_ID, "thread-1", { state: "finished", now: LATER });
    expect(updated).toMatchObject({ state: "finished", link: "https://t3.example/a" });
    expect(await store.getProjectThread(PROJECT_ID, "thread-1")).toEqual(updated);
    expect(await store.updateProjectThreadState(OTHER_PROJECT_ID, "thread-1", { state: "failed" })).toBeUndefined();
  });

  it("records a model switch and clears options when the new model has none", async () => {
    const store = new T3D1Store(env.DB);
    await store.saveProjectThread(
      threadInput({
        selection: { providerInstanceId: "codex", model: "gpt-6", options: [{ id: "fast", value: true }] },
      }),
    );
    const switched = await store.updateProjectThreadModel(PROJECT_ID, "thread-1", {
      selection: { providerInstanceId: "claudeAgent", model: "claude-opus-5-5" },
      now: LATER,
    });
    expect(switched?.model).toBe("claude-opus-5-5");
    expect(switched?.modelOptions).toBeUndefined();
    expect(await store.getProjectThread(PROJECT_ID, "thread-1")).toEqual(switched);
    expect(
      await store.updateProjectThreadModel(PROJECT_ID, "missing", {
        selection: { providerInstanceId: "codex", model: "gpt-6" },
      }),
    ).toBeUndefined();
  });

  it("persists title_source, pinned_at, and archived_at, orders pinned first, and hides archived threads by default (BIT-273)", async () => {
    const store = new T3D1Store(env.DB);
    const createdOlder = await store.saveProjectThread(
      threadInput({ threadId: "older-pinned", title: "Older thread", startedAt: STARTED_AT, updatedAt: STARTED_AT }),
    );
    expect(createdOlder.titleSource).toBe("auto");
    expect(createdOlder.pinnedAt).toBeUndefined();
    expect(createdOlder.archivedAt).toBeUndefined();

    await store.saveProjectThread(
      threadInput({ threadId: "newer", title: "Newer thread", startedAt: LATER, updatedAt: LATER }),
    );
    await store.saveProjectThread(
      threadInput({
        threadId: "archived-one",
        title: "Archived thread",
        startedAt: LATER + 1_000,
        updatedAt: LATER + 1_000,
      }),
    );

    const pinned = await store.updateProjectThread(PROJECT_ID, "older-pinned", {
      title: "Pinned roadmap",
      titleSource: "manual",
      pinnedAt: LATER + 2_000,
    });
    expect(pinned).toMatchObject({
      threadId: "older-pinned",
      title: "Pinned roadmap",
      titleSource: "manual",
      pinnedAt: new Date(LATER + 2_000).toISOString(),
      updatedAt: new Date(STARTED_AT).toISOString(),
    });

    const archived = await store.updateProjectThread(PROJECT_ID, "archived-one", {
      archivedAt: LATER + 3_000,
    });
    expect(archived?.archivedAt).toBe(new Date(LATER + 3_000).toISOString());

    const defaultList = await store.listProjectThreads(PROJECT_ID);
    expect(defaultList.map((t) => t.threadId)).toEqual(["older-pinned", "newer"]);

    const withArchived = await store.listProjectThreads(PROJECT_ID, { includeArchived: true });
    expect(withArchived.map((t) => t.threadId)).toEqual(["older-pinned", "archived-one", "newer"]);

    const unpinnedAndRestored = await store.updateProjectThread(PROJECT_ID, "archived-one", {
      archivedAt: null,
    });
    expect(unpinnedAndRestored?.archivedAt).toBeUndefined();
    await store.updateProjectThread(PROJECT_ID, "older-pinned", { pinnedAt: null });

    const afterUnpin = await store.listProjectThreads(PROJECT_ID);
    expect(afterUnpin.map((t) => t.threadId)).toEqual(["archived-one", "newer", "older-pinned"]);
  });
});
