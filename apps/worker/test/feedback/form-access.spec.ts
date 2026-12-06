import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@bitig/core";
import type { FeedbackFormResponse } from "../../src/routes/feedback";
import { createFeedbackTestContext, resetFeedbackTestHooks } from "./helpers/context";
import type { FeedbackTestContext } from "./helpers/context";

describe("REST API: Feedback form management (BIT-176)", () => {
  let req: FeedbackTestContext["req"];
  let registerAndVerify: FeedbackTestContext["registerAndVerify"];

  beforeEach(async () => {
    ({ req, registerAndVerify } = await createFeedbackTestContext());
  });

  afterEach(resetFeedbackTestHooks);

  it("enforces owner, editor, and viewer roles on feedback form routes", async () => {
    const owner = await registerAndVerify({
      email: "owner@bitig.test",
      username: "owner",
      displayName: "Org Owner",
      organisationName: "Acme Feedback",
    });
    const org = owner.memberships[0]?.organisation;
    expect(org).toBeDefined();
    if (!org) throw new Error("missing org");

    // Invite an editor and a viewer
    const editorInvRes = await req(`/api/orgs/${org.slug}/invitations`, {
      method: "POST",
      cookie: owner.cookie,
      bodyJson: { email: "editor@bitig.test", role: "editor" },
    });
    expect(editorInvRes.status).toBe(201);
    const { token: editorInvite } = await editorInvRes.json<{ token: string }>();

    const viewerInvRes = await req(`/api/orgs/${org.slug}/invitations`, {
      method: "POST",
      cookie: owner.cookie,
      bodyJson: { email: "viewer@bitig.test", role: "viewer" },
    });
    expect(viewerInvRes.status).toBe(201);
    const { token: viewerInvite } = await viewerInvRes.json<{ token: string }>();

    const editor = await registerAndVerify({
      email: "editor@bitig.test",
      username: "editor",
      displayName: "Org Editor",
      inviteToken: editorInvite,
    });
    const viewer = await registerAndVerify({
      email: "viewer@bitig.test",
      username: "viewer",
      displayName: "Org Viewer",
      inviteToken: viewerInvite,
    });

    // Owner creates a project
    const projRes = await req("/api/projects", {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: { name: "Shared Project", key: "SHR" },
    });
    expect(projRes.status).toBe(201);
    const project = await projRes.json<Project>();

    // Owner can create a feedback form
    const ownerFormRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: { name: "Owner Form" },
    });
    expect(ownerFormRes.status).toBe(201);
    const ownerForm = await ownerFormRes.json<FeedbackFormResponse>();
    expect(ownerForm.createdBy).toBe("Org Owner");

    // Editor can also create, patch, rotate, and delete feedback forms
    const editorFormRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      cookie: editor.cookie,
      org: org.slug,
      bodyJson: { name: "Editor Form" },
    });
    expect(editorFormRes.status).toBe(201);
    const editorForm = await editorFormRes.json<FeedbackFormResponse>();
    expect(editorForm.createdBy).toBe("Org Editor");

    const editorPatchRes = await req(`/api/feedback-forms/${ownerForm.id}`, {
      method: "PATCH",
      cookie: editor.cookie,
      org: org.slug,
      bodyJson: { title: "Edited by Editor" },
    });
    expect(editorPatchRes.status).toBe(200);
    expect((await editorPatchRes.json<FeedbackFormResponse>()).title).toBe("Edited by Editor");

    const editorRotateRes = await req(`/api/feedback-forms/${ownerForm.id}/rotate`, {
      method: "POST",
      cookie: editor.cookie,
      org: org.slug,
    });
    expect(editorRotateRes.status).toBe(200);
    const rotatedByEditor = await editorRotateRes.json<FeedbackFormResponse>();
    expect(rotatedByEditor.publicId).not.toBe(ownerForm.publicId);

    // Viewer can list and get feedback forms
    const viewerListRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      cookie: viewer.cookie,
      org: org.slug,
    });
    expect(viewerListRes.status).toBe(200);
    expect(await viewerListRes.json<FeedbackFormResponse[]>()).toHaveLength(2);

    const viewerGetRes = await req(`/api/feedback-forms/${ownerForm.id}`, {
      cookie: viewer.cookie,
      org: org.slug,
    });
    expect(viewerGetRes.status).toBe(200);
    expect((await viewerGetRes.json<FeedbackFormResponse>()).id).toBe(ownerForm.id);

    // Viewer gets 403 Forbidden on all write operations (create, patch, rotate, delete)
    expect(
      (
        await req(`/api/projects/${project.id}/feedback-forms`, {
          method: "POST",
          cookie: viewer.cookie,
          org: org.slug,
          bodyJson: { name: "Viewer Attempt" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await req(`/api/feedback-forms/${ownerForm.id}`, {
          method: "PATCH",
          cookie: viewer.cookie,
          org: org.slug,
          bodyJson: { name: "Viewer Patch" },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await req(`/api/feedback-forms/${ownerForm.id}/rotate`, {
          method: "POST",
          cookie: viewer.cookie,
          org: org.slug,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await req(`/api/feedback-forms/${ownerForm.id}`, {
          method: "DELETE",
          cookie: viewer.cookie,
          org: org.slug,
        })
      ).status,
    ).toBe(403);

    // Editor can delete their form, and owner can delete the remaining form
    expect(
      (
        await req(`/api/feedback-forms/${editorForm.id}`, {
          method: "DELETE",
          cookie: editor.cookie,
          org: org.slug,
        })
      ).status,
    ).toBe(204);
    expect(
      (
        await req(`/api/feedback-forms/${ownerForm.id}`, {
          method: "DELETE",
          cookie: owner.cookie,
          org: org.slug,
        })
      ).status,
    ).toBe(204);
  });

  it("isolates feedback forms across organisations", async () => {
    const alice = await registerAndVerify({
      email: "alice@bitig.test",
      username: "alice",
      displayName: "Alice",
      organisationName: "Alice Org",
    });
    const bob = await registerAndVerify({
      email: "bob@bitig.test",
      username: "bob",
      displayName: "Bob",
      organisationName: "Bob Org",
    });

    const aliceOrg = alice.memberships[0]?.organisation;
    const bobOrg = bob.memberships[0]?.organisation;
    expect(aliceOrg).toBeDefined();
    expect(bobOrg).toBeDefined();
    if (!aliceOrg || !bobOrg) throw new Error("missing orgs");

    const aliceProjRes = await req("/api/projects", {
      method: "POST",
      cookie: alice.cookie,
      org: aliceOrg.slug,
      bodyJson: { name: "Alice Project", key: "ALC" },
    });
    const aliceProject = await aliceProjRes.json<Project>();

    const bobProjRes = await req("/api/projects", {
      method: "POST",
      cookie: bob.cookie,
      org: bobOrg.slug,
      bodyJson: { name: "Bob Project", key: "BOB" },
    });
    const bobProject = await bobProjRes.json<Project>();

    const aliceFormRes = await req(`/api/projects/${aliceProject.id}/feedback-forms`, {
      method: "POST",
      cookie: alice.cookie,
      org: aliceOrg.slug,
      bodyJson: { name: "Alice Feedback" },
    });
    expect(aliceFormRes.status).toBe(201);
    const aliceForm = await aliceFormRes.json<FeedbackFormResponse>();

    // Bob cannot list or create forms on Alice's project
    expect(
      (
        await req(`/api/projects/${aliceProject.id}/feedback-forms`, {
          cookie: bob.cookie,
          org: bobOrg.slug,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/projects/${aliceProject.id}/feedback-forms`, {
          method: "POST",
          cookie: bob.cookie,
          org: bobOrg.slug,
          bodyJson: { name: "Cross-org Form" },
        })
      ).status,
    ).toBe(404);

    // Bob cannot get, patch, rotate, or delete Alice's form (all return 404)
    expect(
      (
        await req(`/api/feedback-forms/${aliceForm.id}`, {
          cookie: bob.cookie,
          org: bobOrg.slug,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/feedback-forms/${aliceForm.id}`, {
          method: "PATCH",
          cookie: bob.cookie,
          org: bobOrg.slug,
          bodyJson: { name: "Hijacked" },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/feedback-forms/${aliceForm.id}/rotate`, {
          method: "POST",
          cookie: bob.cookie,
          org: bobOrg.slug,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await req(`/api/feedback-forms/${aliceForm.id}`, {
          method: "DELETE",
          cookie: bob.cookie,
          org: bobOrg.slug,
        })
      ).status,
    ).toBe(404);

    // Bob's own project forms list is empty and Alice's form remains intact
    const bobFormsRes = await req(`/api/projects/${bobProject.id}/feedback-forms`, {
      cookie: bob.cookie,
      org: bobOrg.slug,
    });
    expect(bobFormsRes.status).toBe(200);
    expect(await bobFormsRes.json()).toEqual([]);

    const aliceCheckRes = await req(`/api/feedback-forms/${aliceForm.id}`, {
      cookie: alice.cookie,
      org: aliceOrg.slug,
    });
    expect(aliceCheckRes.status).toBe(200);
    expect((await aliceCheckRes.json<FeedbackFormResponse>()).name).toBe("Alice Feedback");
  });
});
