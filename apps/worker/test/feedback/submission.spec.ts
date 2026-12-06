import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Project, Task } from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";
import { setFeedbackAbuseCheckHook, type FeedbackFormResponse } from "../../src/routes/feedback";
import { TEST_AUTH_HEADER } from "../constants";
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

  it("POST /f/:publicId accepts form post and JSON, resolves org, creates pending task, writes feedback_entries, bumps counters, and shows thank-you text", async () => {
    // Create a form inside a non-default organisation to verify org resolution from publicId
    const owner = await registerAndVerify({
      email: "maintainer@bitig.test",
      username: "maintainer",
      displayName: "Maintainer",
      organisationName: "Acme Feedback Org",
    });
    const org = owner.memberships[0]?.organisation;
    expect(org).toBeDefined();
    if (!org) throw new Error("missing org");

    const projRes = await req("/api/projects", {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: { name: "Acme Cloud", key: "ACM" },
    });
    expect(projRes.status).toBe(201);
    const project = await projRes.json<Project>();

    const createFormRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: {
        name: "Docs Widget",
        title: "Docs Feedback",
        fields: {
          email: "optional",
          name: true,
          categories: ["Bug", "Docs", "Idea"],
        },
        turnstile: false,
        defaultLabels: ["docs-portal"],
        defaultPriority: "high",
        thankYouText: "Thank you for helping improve Acme Docs!",
      },
    });
    expect(createFormRes.status).toBe(201);
    const form = await createFormRes.json<FeedbackFormResponse>();

    // 1. Submit via URL-encoded HTML form post (unauthenticated, no CSRF headers needed)
    const ts1 = await buildValidTimestampFields(form.publicId);
    const formData = new URLSearchParams({
      title: "Broken code snippet on quickstart",
      body: "Step 3 throws a syntax error when copied.\nSee https://docs.acme.test/quickstart",
      category: "Docs",
      submitterName: "Jane Visitor",
      submitterEmail: "jane@visitor.test",
      pageUrl: "https://docs.acme.test/quickstart",
      ...ts1,
    });
    const postFormRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "User-Agent": "Mozilla/5.0 TestBrowser/1.0",
          "cf-connecting-ip": uniqueIp(),
        },
        body: formData.toString(),
      }),
      env,
    );
    expect(postFormRes.status).toBe(200);
    expect(postFormRes.headers.get("content-type")).toContain("text/html");
    const thankYouHtml = await postFormRes.text();
    expect(thankYouHtml).toContain("Thank you for helping improve Acme Docs!");

    // 2. Submit via JSON POST
    const ts2 = await buildValidTimestampFields(form.publicId);
    const postJsonRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "FeedbackWidget/2.0",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Add dark mode toggle shortcut",
          body: "A keyboard shortcut for dark mode would be handy.",
          category: "Idea",
          ...ts2,
        }),
      }),
      env,
    );
    expect(postJsonRes.status).toBe(200);
    const jsonResult = await postJsonRes.json<{
      ok: boolean;
      thankYouText: string;
      taskId: string;
      entryId: string;
    }>();
    expect(jsonResult.ok).toBe(true);
    expect(jsonResult.thankYouText).toBe("Thank you for helping improve Acme Docs!");
    expect(jsonResult.taskId).toBeTruthy();
    expect(jsonResult.entryId).toBeTruthy();

    // Verify pending tasks were created in the form's organisation & project
    const tasksRes = await req(`/api/tasks?projectId=${project.id}`, {
      cookie: owner.cookie,
      org: org.slug,
    });
    expect(tasksRes.status).toBe(200);
    const tasks = await tasksRes.json<Task[]>();
    expect(tasks).toHaveLength(2);

    const firstTask = tasks.find((t) => t.title === "Broken code snippet on quickstart");
    expect(firstTask).toBeDefined();
    if (!firstTask) throw new Error("missing feedback task");
    expect(firstTask.pendingApproval).toBe(true);
    expect(firstTask.status).toBe("todo");
    expect(firstTask.createdBy).toBe("feedback:Docs Widget");
    expect(firstTask.priority).toBe("high");
    expect(firstTask.labels).toEqual(["feedback", "docs-portal"]);
    expect(firstTask.number).toBe(1);
    expect(firstTask.description).toContain("> Step 3 throws a syntax error when copied.");
    expect(firstTask.description).toContain("- **Form:** Docs Widget");
    expect(firstTask.description).toContain("- **Category:** Docs");
    expect(firstTask.description).toContain("- **Page URL:** https://docs.acme.test/quickstart");
    // Submitter email and name must never be placed in the task description
    expect(firstTask.description).not.toContain("jane@visitor.test");
    expect(firstTask.description).not.toContain("Jane Visitor");

    // Default organisation must not see Acme's feedback tasks
    const defaultOrgTasksRes = await req("/api/tasks", {
      authHeader: TEST_AUTH_HEADER,
    });
    expect(await defaultOrgTasksRes.json<Task[]>()).toEqual([]);

    // Verify feedback_entries rows in D1FeedbackStore
    const store = new D1FeedbackStore({ db: env.DB, orgId: org.id });
    const entries = await store.listEntries({ formId: form.id });
    expect(entries).toHaveLength(2);

    const firstEntry = entries.find((e) => e.taskId === firstTask.id);
    expect(firstEntry).toBeDefined();
    if (!firstEntry) throw new Error("missing feedback entry");
    expect(firstEntry.outcome).toBe("pending");
    expect(firstEntry.category).toBe("Docs");
    expect(firstEntry.submitterName).toBe("Jane Visitor");
    expect(firstEntry.submitterEmail).toBe("jane@visitor.test");
    expect(firstEntry.pageUrl).toBe("https://docs.acme.test/quickstart");
    expect(firstEntry.userAgent).toBe("Mozilla/5.0 TestBrowser/1.0");
    expect(firstEntry.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(firstEntry.bodyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(firstEntry.spamScore).toBe(15); // 1 link in body

    // Verify form counters (submissionCount, lastSubmittedAt, pendingCount) were bumped
    const updatedFormRes = await req(`/api/feedback-forms/${form.id}`, {
      cookie: owner.cookie,
      org: org.slug,
    });
    expect(updatedFormRes.status).toBe(200);
    const updatedForm = await updatedFormRes.json<FeedbackFormResponse>();
    expect(updatedForm.submissionCount).toBe(2);
    expect(updatedForm.pendingCount).toBe(2);
    expect(updatedForm.lastSubmittedAt).toBeDefined();

    // Verify abuse-check hook runs before task creation
    setFeedbackAbuseCheckHook(() => ({ status: "drop" }));
    const ts3 = await buildValidTimestampFields(form.publicId);
    const droppedRes = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Silently dropped bot submission",
          body: "Should not create a task",
          ...ts3,
        }),
      }),
      env,
    );
    expect(droppedRes.status).toBe(200);
    expect(await store.listEntries({ formId: form.id })).toHaveLength(2);
  });

  it("silently drops honeypot submissions before running later checks or creating a task", async () => {
    const projectRes = await req("/api/projects", {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: { name: "Honeypot Project", key: "HNY" },
    });
    const project = await projectRes.json<Project>();

    const createRes = await req(`/api/projects/${project.id}/feedback-forms`, {
      method: "POST",
      authHeader: TEST_AUTH_HEADER,
      bodyJson: {
        name: "Honeypot Form",
        turnstile: false,
        thankYouText: "Received!",
      },
    });
    const form = await createRes.json<FeedbackFormResponse>();

    // Even without a valid timestamp, honeypot runs first and silently drops with 200
    const res = await app.fetch(
      new Request(`${BASE_URL}/f/${form.publicId}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-connecting-ip": uniqueIp(),
        },
        body: JSON.stringify({
          title: "Bot title",
          body: "Bot body",
          website: "https://spam-bot.example.com",
        }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    const json = await res.json<{ ok: boolean; thankYouText: string; taskId?: string }>();
    expect(json.ok).toBe(true);
    expect(json.thankYouText).toBe("Received!");
    expect(json.taskId).toBeUndefined();

    const store = new D1FeedbackStore({ db: env.DB, orgId: form.orgId });
    expect(await store.listEntries({ formId: form.id })).toEqual([]);
    const tasksRes = await req(`/api/tasks?projectId=${project.id}`, {
      authHeader: TEST_AUTH_HEADER,
    });
    expect(await tasksRes.json<Task[]>()).toEqual([]);
  });
});
