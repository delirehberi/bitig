import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CurationCandidate } from "@bitig/core";
import { submitTaskHandoff } from "../src/task-handoffs";
import { CURATION_MODEL, createCurationDecider } from "../src/project-memory/curation-model";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { LEARNING, curationFixture } from "./helpers/curation-fixture";
import { HANDOFF_PACKET, REVIEWER } from "./helpers/handoff-fixture";

const CANDIDATE: CurationCandidate = { kind: "command", title: "Title", body: "Body", tags: [], anchors: [] };
const SENT = { metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } };

describe("curation queue", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("queues a job for a handoff_task call that carries learnings", async () => {
    const send = vi.spyOn(env.MEMORY_QUEUE, "send").mockResolvedValue(SENT);
    const fixture = await curationFixture();
    await fixture.callTool({ taskId: fixture.task.id, packet: HANDOFF_PACKET });
    const handoff = await fixture.store.handoffs.latest(fixture.task.id);
    expect(send).toHaveBeenCalledWith({
      type: "curate",
      orgId: fixture.store.orgId,
      taskId: fixture.task.id,
      handoffId: handoff?.id,
      sourceCommit: null,
    });
  });

  it("queues nothing for a handoff without candidates", async () => {
    const fixture = await curationFixture();
    await expect(fixture.handoff([])).rejects.toThrow("queued no curation job");
  });

  it("keeps the handoff when the queue is unavailable", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fixture = await curationFixture();
    const handoff = await submitTaskHandoff(
      fixture.deps,
      { taskId: fixture.task.id, packet: HANDOFF_PACKET },
      {
        signal: new AbortController().signal,
        curationQueue: { send: () => Promise.reject(new Error("queue down")) },
      },
    );
    expect(await fixture.store.handoffs.latest(fixture.task.id)).toMatchObject({ id: handoff.id });
    expect(error).toHaveBeenCalled();
  });

  it("records a reviewer's bounce as a gotcha", async () => {
    const fixture = await curationFixture();
    await fixture.storage.updateTask(fixture.task.id, { roleId: REVIEWER.id });
    await fixture.store.saveAgentRun({
      id: fixture.run.id,
      taskId: fixture.task.id,
      t3ProjectId: "handoff-project",
      threadId: "reviewer-thread",
      state: "working",
      roleId: REVIEWER.id,
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });
    await submitTaskHandoff(
      fixture.deps,
      {
        taskId: fixture.task.id,
        packet: {
          ...HANDOFF_PACKET,
          status: "blocked",
          suggested_next_role: "junior-web-developer",
          learnings: [],
        },
      },
      {
        signal: new AbortController().signal,
        curationQueue: {
          send: (job) => {
            fixture.jobs.push(job);
            return Promise.resolve(SENT);
          },
        },
      },
    );
    await fixture.deliver(fixture.jobs.at(-1));
    expect(await fixture.onlyEntry()).toMatchObject({
      kind: "gotcha",
      title: HANDOFF_PACKET.summary,
      tags: ["review-bounce"],
      sourceRoleId: REVIEWER.id,
    });
  });

  it("acks a malformed job and a job from another organisation without writing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const fixture = await curationFixture();
    const job = await fixture.handoff([LEARNING]);
    expect((await fixture.deliver({ type: "curate" })).explicitAcks).toEqual(["message"]);
    expect((await fixture.deliver({ ...job, orgId: "another-org" })).explicitAcks).toEqual(["message"]);
    expect(await fixture.entries()).toEqual([]);
  });
});

describe("curation model", () => {
  it.each([
    ["an object", { action: "skip", targetId: "entry" }],
    ["a JSON string", '{"action":"skip","targetId":"entry"}'],
  ])("reads a decision returned as %s", async (_shape, response) => {
    const run = vi.fn(() => Promise.resolve({ response }));
    const decide = createCurationDecider({ run } as unknown as Ai);
    await expect(decide(CANDIDATE, [])).resolves.toEqual({ action: "skip", targetId: "entry" });
    expect(run).toHaveBeenCalledWith(CURATION_MODEL, expect.anything(), expect.anything());
  });

  it("rejects an answer that is not a decision", async () => {
    const run = vi.fn(() => Promise.resolve({ response: { action: "delete" } }));
    await expect(createCurationDecider({ run } as unknown as Ai)(CANDIDATE, [])).rejects.toThrow();
  });
});
