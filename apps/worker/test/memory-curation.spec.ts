import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { applyD1Migrations } from "./helpers/d1-migrations";
import { LEARNING, curationFixture } from "./helpers/curation-fixture";

const CONTRADICTION = { ...LEARNING, body: "Never use make test; call pnpm test directly." };
const DETAIL = { ...LEARNING, body: "Pass TEST_FILTER to test one package.", anchors: ["package.json"] };

describe("project memory curation", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
  });

  it("keeps one entry for a learning repeated across three handoffs and dirties the brief", async () => {
    const fixture = await curationFixture();
    const { projectId, id: taskId } = fixture.task;
    expect(await fixture.curation.briefDirtyAt(projectId)).toBeNull();
    for (let handoff = 0; handoff < 3; handoff += 1) {
      expect((await fixture.curate(LEARNING)).explicitAcks).toEqual(["message"]);
    }
    const entry = await fixture.onlyEntry();
    expect(entry).toMatchObject({ kind: "command", anchors: ["Makefile"], sourceTaskId: taskId, authoritative: false });
    expect(fixture.vectors.stored.get(entry.id)?.namespace).toBe(projectId);
    expect(await fixture.memory.searchKeyword(projectId, "pinned Node")).toHaveLength(1);
    expect(await fixture.curation.briefDirtyAt(projectId)).toBe(entry.updatedAt);
    expect(fixture.decide).not.toHaveBeenCalled();
  });

  it("flags a contradicting learning instead of applying it, once", async () => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    fixture.answer((target) => ({ action: "contradiction", targetId: target.id, reason: "Opposite commands" }));
    await fixture.curate(CONTRADICTION);
    await fixture.curate(CONTRADICTION);
    expect(await fixture.onlyEntry()).toMatchObject({
      body: LEARNING.body,
      contradiction: { proposedBody: CONTRADICTION.body, proposedAnchors: ["Makefile"], reason: "Opposite commands" },
    });
    expect(fixture.decide).toHaveBeenCalledTimes(1);
  });

  it("merges compatible detail into a curator-owned entry", async () => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    const body = `${LEARNING.body} ${DETAIL.body}`;
    fixture.answer((target) => ({ action: "merge", targetId: target.id, title: LEARNING.title, body }));
    await fixture.curate(DETAIL);
    const entry = await fixture.onlyEntry();
    expect(entry).toMatchObject({ body, anchors: ["Makefile", "package.json"] });
    expect(await fixture.memory.searchKeyword(fixture.task.projectId, "TEST_FILTER")).toHaveLength(1);
    expect(await fixture.curation.briefDirtyAt(fixture.task.projectId)).toBe(entry.updatedAt);
  });

  it("clears the needs_verify flag when a curator merge corrects the flagged entry (#BIT-240)", async () => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    const flagged = await fixture.onlyEntry();
    await fixture.memory.update(fixture.task.projectId, flagged.id, { status: "needs_verify" });
    const body = `${LEARNING.body} ${DETAIL.body}`;
    fixture.answer((target) => ({ action: "merge", targetId: target.id, title: LEARNING.title, body }));
    await fixture.curate(DETAIL);
    const merged = await fixture.onlyEntry();
    expect(merged).toMatchObject({ body, status: "active" });
    expect(merged.verifiedAt).not.toBeNull();
  });

  it("supersedes an obsolete entry and re-embeds both", async () => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    const old = await fixture.onlyEntry();
    fixture.answer((target) => ({ action: "supersede", targetId: target.id }));
    await fixture.curate(DETAIL);
    const entries = await fixture.entries();
    const replacement = entries.find((entry) => entry.id !== old.id);
    expect(replacement).toMatchObject({ body: DETAIL.body, status: "active", anchors: ["Makefile", "package.json"] });
    expect(entries.find((entry) => entry.id === old.id)).toMatchObject({
      status: "superseded",
      supersededBy: replacement?.id,
    });
    expect(fixture.vectors.stored.get(old.id)?.metadata?.status).toBe("superseded");
  });

  it.each(["merge", "supersede"] as const)("never lets a %s overwrite a human-edited entry", async (action) => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    const { id } = await fixture.onlyEntry();
    await fixture.memory.update(fixture.task.projectId, id, { authoritative: true });
    fixture.answer((target) => ({ action, targetId: target.id, title: "Rewritten", body: "Rewritten" }));
    await fixture.curate(DETAIL);
    expect(await fixture.onlyEntry()).toMatchObject({
      body: LEARNING.body,
      status: "active",
      contradiction: { proposedBody: DETAIL.body },
    });
  });

  it("keeps a human edit made while the model was deciding, then decides again", async () => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    const { id } = await fixture.onlyEntry();
    const merge = { action: "merge", targetId: id, title: "Rewritten", body: "Rewritten" } as const;
    fixture.decide.mockImplementationOnce(async () => {
      await fixture.memory.update(fixture.task.projectId, id, { body: "Edited by a person", authoritative: true });
      return merge;
    });
    const job = await fixture.handoff([DETAIL]);
    expect((await fixture.deliver(job)).retryMessages).toMatchObject([{ msgId: "message" }]);
    expect(await fixture.onlyEntry()).toMatchObject({ body: "Edited by a person", contradiction: null });

    fixture.decide.mockResolvedValueOnce(merge);
    expect((await fixture.deliver(job)).explicitAcks).toEqual(["message"]);
    expect(await fixture.onlyEntry()).toMatchObject({
      body: "Edited by a person",
      contradiction: { proposedBody: DETAIL.body },
    });
  });

  it("repairs a failed vector upsert on redelivery without applying the learning twice", async () => {
    const fixture = await curationFixture();
    fixture.vectors.upsert.mockRejectedValueOnce(new Error("Vectorize unavailable"));
    const job = await fixture.handoff([LEARNING]);
    expect((await fixture.deliver(job)).retryMessages).toHaveLength(1);
    expect(fixture.vectors.stored.size).toBe(0);
    expect((await fixture.deliver(job)).explicitAcks).toEqual(["message"]);
    expect(fixture.vectors.stored.has((await fixture.onlyEntry()).id)).toBe(true);
  });

  it("retries instead of writing when the model names an entry it was not shown", async () => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    fixture.decide.mockResolvedValue({ action: "supersede", targetId: "another-project-entry" });
    expect((await fixture.curate(DETAIL)).retryMessages).toHaveLength(1);
    expect(await fixture.onlyEntry()).toMatchObject({ body: LEARNING.body, status: "active" });
  });

  it("still lets a project with memory be deleted", async () => {
    const fixture = await curationFixture();
    await fixture.curate(LEARNING);
    await fixture.storage.deleteProject(fixture.task.projectId);
    expect(await fixture.curation.briefDirtyAt(fixture.task.projectId)).toBeNull();
  });
});
