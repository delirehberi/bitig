import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Comment, Project, Task } from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";
import {
  GENERIC_FEEDBACK_SUBMISSION_ERROR,
  computeFeedbackIpHash,
  type FeedbackFormResponse,
} from "../../src/routes/feedback";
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

  it("supports merge, reject, and spam actions on feedback tasks, enforcing editor/owner role and feeding spam IP block counters (#BIT-179)", async () => {
    const owner = await registerAndVerify({
      email: "actions-owner@acme.test",
      username: "actions-owner",
      displayName: "Actions Owner",
      organisationName: "Actions Org",
    });
    const org = owner.memberships[0]?.organisation;
    expect(org).toBeDefined();
    if (!org) throw new Error("missing org");

    const editorInvRes = await req(`/api/orgs/${org.slug}/invitations`, {
      method: "POST",
      cookie: owner.cookie,
      bodyJson: { email: "actions-editor@acme.test", role: "editor" },
    });
    expect(editorInvRes.status).toBe(201);
    const { token: editorInvite } = await editorInvRes.json<{ token: string }>();

    const viewerInvRes = await req(`/api/orgs/${org.slug}/invitations`, {
      method: "POST",
      cookie: owner.cookie,
      bodyJson: { email: "actions-viewer@acme.test", role: "viewer" },
    });
    expect(viewerInvRes.status).toBe(201);
    const { token: viewerInvite } = await viewerInvRes.json<{ token: string }>();

    const editor = await registerAndVerify({
      email: "actions-editor@acme.test",
      username: "actions-editor",
      displayName: "Actions Editor",
      inviteToken: editorInvite,
    });
    const viewer = await registerAndVerify({
      email: "actions-viewer@acme.test",
      username: "actions-viewer",
      displayName: "Actions Viewer",
      inviteToken: viewerInvite,
    });

    const projectRes = await req("/api/projects", {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: { name: "Actions Project", key: "ACT" },
    });
    const project = await projectRes.json<Project>();

    // Existing canonical task to merge duplicate feedback into
    const canonicalTaskRes = await req("/api/tasks", {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: {
        projectId: project.id,
        title: "Support dark mode in settings",
        description: "Tracking issue for dark mode.",
      },
    });
    const canonicalTask = await canonicalTaskRes.json<Task>();

    const formRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: {
        name: "Product Feedback",
        turnstile: false,
      },
    });
    const form = await formRes.json<FeedbackFormResponse>();
    const ts = await buildValidTimestampFields(form.publicId);

    async function submitFeedback(title: string, body: string, ip = uniqueIp()) {
      const res = await app.fetch(
        new Request(`${BASE_URL}/f/${form.publicId}`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "cf-connecting-ip": ip,
          },
          body: JSON.stringify({
            title,
            body,
            pageUrl: "https://acme.test/app",
            ...ts,
          }),
        }),
        env,
      );
      expect(res.status).toBe(200);
      return res.json<{ taskId: string; entryId: string }>();
    }

    const toMerge = await submitFeedback(
      "Dark mode request",
      "Please add a dark theme toggle to the settings page.",
    );
    const toReject = await submitFeedback(
      "Off-topic question",
      "Where is the billing portal?",
    );
    const spammerClientIp = "198.51.100.200";
    const toSpam = await submitFeedback(
      "Sneaky manual spam",
      "Contact our agency for backlinks.",
      spammerClientIp,
    );

    // 1. Viewer is forbidden (403) from merge, reject, and spam write actions
    const viewerMerge = await req(`/api/tasks/${toMerge.taskId}/feedback/merge`, {
      method: "POST",
      cookie: viewer.cookie,
      org: org.slug,
      bodyJson: { taskId: canonicalTask.id },
    });
    expect(viewerMerge.status).toBe(403);

    const viewerReject = await req(`/api/tasks/${toReject.taskId}/feedback/reject`, {
      method: "POST",
      cookie: viewer.cookie,
      org: org.slug,
    });
    expect(viewerReject.status).toBe(403);

    const viewerSpam = await req(`/api/tasks/${toSpam.taskId}/feedback/spam`, {
      method: "POST",
      cookie: viewer.cookie,
      org: org.slug,
    });
    expect(viewerSpam.status).toBe(403);

    // Cannot merge a task into itself
    const selfMerge = await req(`/api/tasks/${toMerge.taskId}/feedback/merge`, {
      method: "POST",
      cookie: editor.cookie,
      org: org.slug,
      bodyJson: { taskId: toMerge.taskId },
    });
    expect(selfMerge.status).toBe(400);

    // 2. Editor merges feedback task into canonicalTask
    const mergeRes = await req(`/api/tasks/${toMerge.taskId}/feedback/merge`, {
      method: "POST",
      cookie: editor.cookie,
      org: org.slug,
      bodyJson: { taskId: canonicalTask.id },
    });
    expect(mergeRes.status).toBe(200);
    const mergeJson = await mergeRes.json<{
      outcome: string;
      taskId: string | null;
      deletedTaskId: string;
      targetTaskId: string;
      comment: Comment;
    }>();
    expect(mergeJson.outcome).toBe("merged");
    expect(mergeJson.taskId).toBeNull();
    expect(mergeJson.deletedTaskId).toBe(toMerge.taskId);
    expect(mergeJson.targetTaskId).toBe(canonicalTask.id);
    expect(mergeJson.comment.body).toContain("Dark mode request");
    expect(mergeJson.comment.body).toContain(
      "Please add a dark theme toggle to the settings page.",
    );

    // Feedback task was deleted and comment exists on canonicalTask
    expect(
      (
        await req(`/api/tasks/${toMerge.taskId}`, {
          cookie: viewer.cookie,
          org: org.slug,
        })
      ).status,
    ).toBe(404);
    const commentsRes = await req(`/api/tasks/${canonicalTask.id}/comments`, {
      cookie: viewer.cookie,
      org: org.slug,
    });
    const comments = await commentsRes.json<Comment[]>();
    expect(comments).toHaveLength(1);
    expect(comments[0]?.body).toContain(
      "Please add a dark theme toggle to the settings page.",
    );

    // 3. Editor rejects feedback task
    const rejectRes = await req(`/api/tasks/${toReject.taskId}/feedback/reject`, {
      method: "POST",
      cookie: editor.cookie,
      org: org.slug,
    });
    expect(rejectRes.status).toBe(200);
    const rejectJson = await rejectRes.json<{
      outcome: string;
      taskId: string | null;
      deletedTaskId: string;
    }>();
    expect(rejectJson.outcome).toBe("rejected");
    expect(rejectJson.taskId).toBeNull();
    expect(rejectJson.deletedTaskId).toBe(toReject.taskId);
    expect(
      (
        await req(`/api/tasks/${toReject.taskId}`, {
          cookie: viewer.cookie,
          org: org.slug,
        })
      ).status,
    ).toBe(404);

    // 4. Owner marks feedback task as spam -> deletes task, sets outcome "spam", and blocks IP hash on form
    const spamActionRes = await req(`/api/tasks/${toSpam.taskId}/feedback/spam`, {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
    });
    expect(spamActionRes.status).toBe(200);
    const spamActionJson = await spamActionRes.json<{
      outcome: string;
      taskId: string | null;
      deletedTaskId: string;
      blockedIp: boolean;
    }>();
    expect(spamActionJson.outcome).toBe("spam");
    expect(spamActionJson.taskId).toBeNull();
    expect(spamActionJson.deletedTaskId).toBe(toSpam.taskId);
    expect(spamActionJson.blockedIp).toBe(true);

    // Form's blockedIpHashes now contains spammerClientIp's HMAC hash, blocking subsequent posts from that IP
    const expectedSpammerIpHash = await computeFeedbackIpHash(spammerClientIp, {
      FEEDBACK_IP_SECRET: "",
      SESSION_SECRET: env.SESSION_SECRET,
    });
    const formAfterSpam = await (
      await req(`/api/feedback-forms/${form.id}`, {
        cookie: owner.cookie,
        org: org.slug,
      })
    ).json<FeedbackFormResponse>();
    expect(formAfterSpam.blockedIpHashes).toContain(expectedSpammerIpHash);
    expect(formAfterSpam.pendingCount).toBe(0);

    const blockedFollowUp = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": spammerClientIp,
        },
        body: JSON.stringify({
          title: "Another post from spammer IP",
          body: "Should be blocked by form's blockedIpHashes",
          ...ts,
        }),
      }),
      env,
    );
    expect(blockedFollowUp.status).toBe(400);
    expect(await blockedFollowUp.json()).toEqual({
      error: "submission_rejected",
      message: GENERIC_FEEDBACK_SUBMISSION_ERROR,
    });

    // Verify all 3 entry outcomes in D1FeedbackStore
    const store = new D1FeedbackStore({ db: env.DB, orgId: org.id });
    expect((await store.getEntry(toMerge.entryId))?.outcome).toBe("merged");
    expect((await store.getEntry(toReject.entryId))?.outcome).toBe("rejected");
    expect((await store.getEntry(toSpam.entryId))?.outcome).toBe("spam");
  });
});
