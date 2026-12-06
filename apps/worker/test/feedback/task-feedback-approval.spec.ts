import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project, Task } from "@bitig/core";
import type { FeedbackFormResponse, TaskFeedbackEntryResponse } from "../../src/routes/feedback";
import {
  BASE_URL,
  buildValidTimestampFields,
  createFeedbackTestContext,
  resetFeedbackTestHooks,
  uniqueIp,
} from "./helpers/context";
import type { FeedbackTestContext } from "./helpers/context";

describe("REST API: Feedback form management (BIT-176)", () => {
  let app: FeedbackTestContext["app"];
  let req: FeedbackTestContext["req"];
  let registerAndVerify: FeedbackTestContext["registerAndVerify"];

  beforeEach(async () => {
    ({ app, req, registerAndVerify } = await createFeedbackTestContext());
  });

  afterEach(resetFeedbackTestHooks);

  it("supports GET /api/tasks/:id/feedback for org members and sets outcome to 'approved' on task approval (#BIT-179)", async () => {
    const owner = await registerAndVerify({
      email: "triage-owner@acme.test",
      username: "triage-owner",
      displayName: "Triage Owner",
      organisationName: "Triage Org",
    });
    const org = owner.memberships[0]?.organisation;
    expect(org).toBeDefined();
    if (!org) throw new Error("missing org");

    const editorInvRes = await req(`/api/orgs/${org.slug}/invitations`, {
      method: "POST",
      cookie: owner.cookie,
      bodyJson: { email: "triage-editor@acme.test", role: "editor" },
    });
    expect(editorInvRes.status).toBe(201);
    const { token: editorInvite } = await editorInvRes.json<{ token: string }>();

    const viewerInvRes = await req(`/api/orgs/${org.slug}/invitations`, {
      method: "POST",
      cookie: owner.cookie,
      bodyJson: { email: "triage-viewer@acme.test", role: "viewer" },
    });
    expect(viewerInvRes.status).toBe(201);
    const { token: viewerInvite } = await viewerInvRes.json<{ token: string }>();

    const editor = await registerAndVerify({
      email: "triage-editor@acme.test",
      username: "triage-editor",
      displayName: "Triage Editor",
      inviteToken: editorInvite,
    });
    const viewer = await registerAndVerify({
      email: "triage-viewer@acme.test",
      username: "triage-viewer",
      displayName: "Triage Viewer",
      inviteToken: viewerInvite,
    });
    const outsider = await registerAndVerify({
      email: "triage-outsider@other.test",
      username: "triage-outsider",
      displayName: "Triage Outsider",
      organisationName: "Outsider Org",
    });

    const projectRes = await req("/api/projects", {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: { name: "Triage Project", key: "TRI" },
    });
    const project = await projectRes.json<Project>();

    // Regular non-feedback task returns 404 on GET /api/tasks/:id/feedback
    const normalTaskRes = await req("/api/tasks", {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: { projectId: project.id, title: "Regular task" },
    });
    const normalTask = await normalTaskRes.json<Task>();
    const nonFeedbackRes = await req(`/api/tasks/${normalTask.id}/feedback`, {
      cookie: viewer.cookie,
      org: org.slug,
    });
    expect(nonFeedbackRes.status).toBe(404);

    // Create feedback form and submit a feedback item
    const formRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      cookie: editor.cookie,
      org: org.slug,
      bodyJson: {
        name: "Triage Widget",
        title: "Report an Issue",
        turnstile: false,
        fields: {
          email: "optional",
          name: true,
          categories: ["Bug", "UX"],
        },
      },
    });
    const form = await formRes.json<FeedbackFormResponse>();

    const ts = await buildValidTimestampFields(form.publicId);
    const submitRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Dropdown clips on mobile",
          body: "When opening the user menu on a 375px screen, the bottom items are clipped.",
          category: "UX",
          submitterName: "Alex Submitter",
          submitterEmail: "alex@submitter.test",
          pageUrl: "https://app.acme.test/settings",
          ...ts,
        }),
      }),
      env,
    );
    expect(submitRes.status).toBe(200);
    const submitted = await submitRes.json<{ taskId: string; entryId: string }>();

    // Viewer, editor, and owner can all GET /api/tasks/:id/feedback
    for (const member of [viewer, editor, owner]) {
      const getFeedbackRes = await req(`/api/tasks/${submitted.taskId}/feedback`, {
        cookie: member.cookie,
        org: org.slug,
      });
      expect(getFeedbackRes.status).toBe(200);
      const entry = await getFeedbackRes.json<TaskFeedbackEntryResponse>();
      expect(entry.id).toBe(submitted.entryId);
      expect(entry.taskId).toBe(submitted.taskId);
      expect(entry.formId).toBe(form.id);
      expect(entry.formName).toBe("Triage Widget");
      expect(entry.form).toEqual({
        id: form.id,
        name: "Triage Widget",
        title: "Report an Issue",
        publicId: form.publicId,
      });
      expect(entry.category).toBe("UX");
      expect(entry.submitterName).toBe("Alex Submitter");
      expect(entry.submitterEmail).toBe("alex@submitter.test");
      expect(entry.submitter).toEqual({
        name: "Alex Submitter",
        email: "alex@submitter.test",
      });
      expect(entry.pageUrl).toBe("https://app.acme.test/settings");
      expect(entry.outcome).toBe("pending");
    }

    // Outsider in another org cannot access GET /api/tasks/:id/feedback
    const outsiderRes = await req(`/api/tasks/${submitted.taskId}/feedback`, {
      cookie: outsider.cookie,
    });
    expect(outsiderRes.status).toBe(404);

    // Approving the task via PATCH /api/tasks/:id ({ pendingApproval: null }) sets outcome to "approved"
    const approveRes = await req(`/api/tasks/${submitted.taskId}`, {
      method: "PATCH",
      cookie: editor.cookie,
      org: org.slug,
      bodyJson: { pendingApproval: null },
    });
    expect(approveRes.status).toBe(200);
    const approvedTask = await approveRes.json<Task>();
    expect(approvedTask.pendingApproval).toBeUndefined();

    const afterApproveFeedbackRes = await req(
      `/api/tasks/${submitted.taskId}/feedback`,
      {
        cookie: viewer.cookie,
        org: org.slug,
      },
    );
    expect(afterApproveFeedbackRes.status).toBe(200);
    const approvedEntry = await afterApproveFeedbackRes.json<TaskFeedbackEntryResponse>();
    expect(approvedEntry.outcome).toBe("approved");
    expect(approvedEntry.reviewedBy).toBe("Triage Editor");
    expect(approvedEntry.reviewedAt).toBeDefined();
  });
});
