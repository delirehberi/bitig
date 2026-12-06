import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";
import type { FeedbackFormResponse } from "../../src/routes/feedback";
import { TEST_AUTH_HEADER } from "../constants";
import { BASE_URL, createFeedbackTestContext, resetFeedbackTestHooks } from "./helpers/context";
import type { FeedbackTestContext } from "./helpers/context";

describe("REST API: Feedback form management (BIT-176)", () => {
  let req: FeedbackTestContext["req"];

  beforeEach(async () => {
    ({ req } = await createFeedbackTestContext());
  });

  afterEach(resetFeedbackTestHooks);

  it("supports creating, listing, reading, patching, rotating, and deleting feedback forms with public link and pending count", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Feedback App", key: "FBK" },
    });
    expect(projectRes.status).toBe(201);
    const project = await projectRes.json<Project>();

    // Empty list initially
    const initialListRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      authHeader: TEST_AUTH_HEADER,
    });
    expect(initialListRes.status).toBe(200);
    expect(await initialListRes.json()).toEqual([]);

    // Create a form under the project
    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Public Bugs",
        title: "Report an Issue",
        intro: "Tell us what broke.",
        fields: {
          email: "required",
          name: true,
          categories: ["Bug", "Feature"],
        },
        allowedOrigins: ["https://app.example.com/"],
        turnstile: false,
        defaultLabels: ["triage"],
        defaultPriority: "high",
        thankYouText: "Thanks for reporting!",
        accentColor: "#2563EB",
      },
    });
    expect(createRes.status).toBe(201);
    const created = await createRes.json<FeedbackFormResponse>();
    expect(created.projectId).toBe(project.id);
    expect(created.name).toBe("Public Bugs");
    expect(created.title).toBe("Report an Issue");
    expect(created.intro).toBe("Tell us what broke.");
    expect(created.enabled).toBe(true);
    expect(created.turnstile).toBe(false);
    expect(created.allowedOrigins).toEqual(["https://app.example.com"]);
    expect(created.defaultLabels).toEqual(["triage"]);
    expect(created.defaultPriority).toBe("high");
    expect(created.accentColor).toBe("#2563eb");
    expect(created.publicId.length).toBeGreaterThanOrEqual(16);
    expect(created.publicPath).toBe(`/f/${created.publicId}`);
    expect(created.publicUrl).toBe(`${BASE_URL}/f/${created.publicId}`);
    expect(created.publicLink).toBe(`${BASE_URL}/f/${created.publicId}`);
    expect(created.pendingCount).toBe(0);

    // Seed pending and non-pending entries in D1FeedbackStore to verify pendingCount
    const store = new D1FeedbackStore({ db: env.DB, orgId: created.orgId });
    await store.createEntry({
      formId: created.id,
      outcome: "pending",
      category: "Bug",
    });
    await store.createEntry({
      formId: created.id,
      outcome: "pending",
      category: "Feature",
    });
    await store.createEntry({
      formId: created.id,
      outcome: "approved",
    });
    await store.createEntry({
      formId: created.id,
      outcome: "spam",
    });

    // GET /api/projects/:id/feedback-forms returns the form with pendingCount = 2
    const listRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      authHeader: TEST_AUTH_HEADER,
    });
    expect(listRes.status).toBe(200);
    const listed = await listRes.json<FeedbackFormResponse[]>();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.id).toBe(created.id);
    expect(listed[0]?.pendingCount).toBe(2);
    expect(listed[0]?.publicUrl).toBe(`${BASE_URL}/f/${created.publicId}`);
    expect(listed[0]?.publicLink).toBe(`${BASE_URL}/f/${created.publicId}`);

    // GET /api/feedback-forms/:id returns the form with pendingCount = 2
    const getRes = await req(`/api/feedback-forms/${created.id}`, {
      authHeader: TEST_AUTH_HEADER,
    });
    expect(getRes.status).toBe(200);
    const fetched = await getRes.json<FeedbackFormResponse>();
    expect(fetched.id).toBe(created.id);
    expect(fetched.pendingCount).toBe(2);
    expect(fetched.publicUrl).toBe(`${BASE_URL}/f/${created.publicId}`);

    // PATCH /api/feedback-forms/:id updates fields and preserves pendingCount
    const patchRes = await req(`/api/feedback-forms/${created.id}`, {
      method: "PATCH",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Renamed Bugs",
        enabled: false,
        defaultLabels: null,
        accentColor: null,
      },
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json<FeedbackFormResponse>();
    expect(patched.name).toBe("Renamed Bugs");
    expect(patched.enabled).toBe(false);
    expect(patched.defaultLabels).toBeUndefined();
    expect(patched.accentColor).toBeUndefined();
    expect(patched.pendingCount).toBe(2);
    expect(patched.publicId).toBe(created.publicId);

    // POST /api/feedback-forms/:id/rotate generates a new publicId and updates publicUrl / publicLink
    const rotateRes = await req(`/api/feedback-forms/${created.id}/rotate`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
    });
    expect(rotateRes.status).toBe(200);
    const rotated = await rotateRes.json<FeedbackFormResponse>();
    expect(rotated.id).toBe(created.id);
    expect(rotated.publicId).not.toBe(created.publicId);
    expect(rotated.publicPath).toBe(`/f/${rotated.publicId}`);
    expect(rotated.publicUrl).toBe(`${BASE_URL}/f/${rotated.publicId}`);
    expect(rotated.publicLink).toBe(`${BASE_URL}/f/${rotated.publicId}`);
    expect(rotated.pendingCount).toBe(2);

    // DELETE /api/feedback-forms/:id deletes the form and returns 204
    const deleteRes = await req(`/api/feedback-forms/${created.id}`, {
      method: "DELETE",
      authHeader: TEST_AUTH_HEADER,
    });
    expect(deleteRes.status).toBe(204);

    // Subsequent GET / PATCH / DELETE / rotate return 404
    expect(
      (await req(`/api/feedback-forms/${created.id}`, { authHeader: TEST_AUTH_HEADER })).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/feedback-forms/${created.id}`, {
          method: "PATCH",
          authHeader: TEST_AUTH_HEADER,
          bodyJson: { name: "Gone" },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/feedback-forms/${created.id}`, {
          method: "DELETE",
          authHeader: TEST_AUTH_HEADER,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/feedback-forms/${created.id}/rotate`, {
          method: "POST",
          authHeader: TEST_AUTH_HEADER,
        })
      ).status,
    ).toBe(404);
  });

  it("validates payloads and returns 404 for unknown projects or forms", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Validation App", key: "VAL" },
    });
    const project = await projectRes.json<Project>();

    // Invalid create payload (empty name, invalid origin, >10 categories)
    const badCreate = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "   ",
        allowedOrigins: ["not-a-url"],
      },
    });
    expect(badCreate.status).toBe(400);
    expect(await badCreate.json()).toMatchObject({ error: "validation_error" });

    // Unknown project on GET and POST
    const unknownId = "01940000-0000-7000-8000-999999999999";
    expect(
      (
        await req(`/api/projects/${unknownId}/feedback-forms`, {
          authHeader: TEST_AUTH_HEADER,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/projects/${unknownId}/feedback-forms`, {
          method: "POST",
          authHeader: TEST_AUTH_HEADER,
          bodyJson: { name: "Orphan Form" },
        })
      ).status,
    ).toBe(404);

    // Empty PATCH body fails validation
    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Valid Form" },
    });
    const form = await createRes.json<FeedbackFormResponse>();

    const emptyPatch = await req(`/api/feedback-forms/${form.id}`, {
      method: "PATCH",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {},
    });
    expect(emptyPatch.status).toBe(400);
    expect(await emptyPatch.json()).toMatchObject({ error: "validation_error" });

    // Rejects unauthenticated requests with 401 and cross-site writes with 403 (CSRF)
    expect((await req(`/api/projects/${project.id}/feedback-forms`)).status).toBe(401);
    expect((await req(`/api/feedback-forms/${form.id}`)).status).toBe(401);
    expect(
      (
        await req(`/api/projects/${project.id}/feedback-forms`, {
          method: "POST",
          authHeader: TEST_AUTH_HEADER,
          origin: "https://evil.example.com",
          bodyJson: { name: "CSRF Form" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await req(`/api/feedback-forms/${form.id}/rotate`, {
          method: "POST",
          authHeader: TEST_AUTH_HEADER,
          origin: "https://evil.example.com",
        })
      ).status,
    ).toBe(403);
  });
});
