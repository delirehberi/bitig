import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, NotFoundError, ValidationError } from "@bitig/core";
import { createTestRuntime } from "@bitig/core/testing";
import { D1Storage } from "./d1-storage";
import { D1FeedbackStore, findFormByPublicId } from "./feedback-store";
import { SECOND_ORG_ID, setupFeedbackDatabase } from "./test-helpers/feedback-schema";

describe("D1FeedbackStore (BIT-175)", () => {
  beforeEach(setupFeedbackDatabase);

  it("performs form CRUD scoped by organisation and resolves orgId via findFormByPublicId", async () => {
    const runtime = createTestRuntime();
    const org1Storage = new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID, deps: runtime });
    const org2Storage = new D1Storage({ db: env.DB, orgId: SECOND_ORG_ID, deps: runtime });

    const p1 = await org1Storage.createProject({ name: "Alpha", key: "ALP" });
    const p2 = await org2Storage.createProject({ name: "Beta", key: "BET" });

    const org1Feedback = new D1FeedbackStore({
      db: env.DB,
      orgId: DEFAULT_ORGANISATION_ID,
      deps: runtime,
    });
    const org2Feedback = new D1FeedbackStore(env.DB, SECOND_ORG_ID, runtime);

    // Cannot create a form on another org's project
    await expect(
      org1Feedback.createForm({
        projectId: p2.id,
        name: "Cross-org attempt",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    const form1 = await org1Feedback.createForm(
      {
        projectId: p1.id,
        name: "Bug Reports",
        title: "Report a bug",
        intro: "Let us know what went wrong.",
        fields: {
          email: "required",
          name: true,
          categories: ["UI", "API"],
          bannedWords: ["crypto"],
        },
        allowedOrigins: ["https://app.example.com/"],
        turnstile: true,
        defaultLabels: ["triage", "customer"],
        defaultPriority: "high",
        thankYouText: "Thanks for reporting!",
        accentColor: "#2563EB",
        bannedWords: ["spamlink"],
      },
      { actor: "emre" },
    );

    expect(form1.orgId).toBe(DEFAULT_ORGANISATION_ID);
    expect(form1.projectId).toBe(p1.id);
    expect(form1.publicId.length).toBeGreaterThanOrEqual(16);
    expect(form1.allowedOrigins).toEqual(["https://app.example.com"]);
    expect(form1.fields).toEqual({
      email: "required",
      name: true,
      categories: ["UI", "API"],
      bannedWords: ["crypto"],
    });
    expect(form1.defaultLabels).toEqual(["triage", "customer"]);
    expect(form1.defaultPriority).toBe("high");
    expect(form1.accentColor).toBe("#2563eb");
    expect(form1.bannedWords).toEqual(["spamlink"]);
    expect(form1.createdBy).toBe("emre");
    expect(form1.submissionCount).toBe(0);

    const form2 = await org2Feedback.createForm({
      projectId: p2.id,
      name: "Second Org Feedback",
    });

    // Org isolation on getForm / getFormByPublicId / listForms / updateForm / deleteForm
    expect(await org1Feedback.getForm(form1.id)).toEqual(form1);
    expect(await org1Feedback.getForm(form2.id)).toBeNull();
    expect(await org2Feedback.getForm(form1.id)).toBeNull();

    expect(await org1Feedback.getFormByPublicId(form1.publicId)).toEqual(form1);
    expect(await org2Feedback.getFormByPublicId(form1.publicId)).toBeNull();

    expect(await org1Feedback.listForms()).toEqual([form1]);
    expect(await org1Feedback.listForms(p1.id)).toEqual([form1]);
    expect(await org1Feedback.listForms(p2.id)).toEqual([]);
    expect(await org2Feedback.listForms()).toEqual([form2]);

    // findFormByPublicId resolves owning org across the database (like findWebhookOrgId)
    expect(await findFormByPublicId(env.DB, form1.publicId)).toBe(DEFAULT_ORGANISATION_ID);
    expect(await org1Feedback.findFormByPublicId(form2.publicId)).toBe(SECOND_ORG_ID);
    expect(await findFormByPublicId(env.DB, "unknown_public_id_123456")).toBeNull();
    expect(await findFormByPublicId(env.DB, "short")).toBeNull();

    // Update form
    runtime.testClock.advance(5_000);
    const updated = await org1Feedback.updateForm(form1.id, {
      name: "Updated Bug Reports",
      enabled: false,
      turnstile: false,
      defaultLabels: null,
      defaultPriority: null,
      accentColor: null,
      bannedWords: null,
    });
    expect(updated.name).toBe("Updated Bug Reports");
    expect(updated.enabled).toBe(false);
    expect(updated.turnstile).toBe(false);
    expect(updated.defaultLabels).toBeUndefined();
    expect(updated.defaultPriority).toBeUndefined();
    expect(updated.accentColor).toBeUndefined();
    expect(updated.bannedWords).toBeUndefined();
    expect(Date.parse(updated.updatedAt)).toBeGreaterThan(Date.parse(form1.updatedAt));

    await expect(
      org2Feedback.updateForm(form1.id, { name: "Hijack" }),
    ).rejects.toBeInstanceOf(NotFoundError);

    // Record submission counter
    runtime.testClock.advance(2_000);
    const bumped = await org1Feedback.recordFormSubmission(form1.id);
    expect(bumped.submissionCount).toBe(1);
    expect(bumped.lastSubmittedAt).toBeDefined();

    // Delete form
    await expect(org2Feedback.deleteForm(form1.id)).rejects.toBeInstanceOf(NotFoundError);
    await org1Feedback.deleteForm(form1.id);
    expect(await org1Feedback.getForm(form1.id)).toBeNull();
  });

  it("rotates a form's publicId and rejects collisions", async () => {
    const runtime = createTestRuntime();
    const storage = new D1Storage({ db: env.DB, deps: runtime });
    const project = await storage.createProject({ name: "Rotate Project" });
    const store = new D1FeedbackStore({ db: env.DB, deps: runtime });

    const formA = await store.createForm({
      projectId: project.id,
      name: "Form A",
    });
    const formB = await store.createForm({
      projectId: project.id,
      name: "Form B",
    });

    const originalPublicId = formA.publicId;
    runtime.testClock.advance(1_000);
    const rotated = await store.rotatePublicId(formA.id);
    expect(rotated.publicId).not.toBe(originalPublicId);
    expect(rotated.publicId.length).toBeGreaterThanOrEqual(16);
    expect(await store.getFormByPublicId(originalPublicId)).toBeNull();
    expect(await store.getFormByPublicId(rotated.publicId)).toEqual(rotated);

    // Rotating to an existing publicId throws ValidationError
    await expect(
      store.rotatePublicId(formA.id, formB.publicId),
    ).rejects.toBeInstanceOf(ValidationError);
  });
});
