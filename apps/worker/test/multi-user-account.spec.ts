import { beforeEach, describe, expect, it } from "vitest";
import type { Comment, Project, Task, User } from "@bitig/core";
import { TEST_AUTH_HEADER, TEST_BOOTSTRAP_EMAIL } from "./constants";
import { mailer, setUp, req, registerAndVerify } from "./helpers/multi-user";

describe("multi-user organisations, permissions, tokens, invitations, profile and admin", () => {
  beforeEach(setUp);

  it("issues per-user personal access tokens scoped to an organisation and revokes them on removal", async () => {
    const user = await registerAndVerify({
      email: "dev@bitig.test",
      username: "devuser",
      displayName: "Dev User",
      organisationName: "Dev Org",
    });
    const org = user.memberships[0]?.organisation;
    expect(org).toBeDefined();
    if (!org) throw new Error("missing org");

    const createTokenRes = await req("/api/me/tokens", {
      method: "POST",
      cookie: user.cookie,
      bodyJson: { orgId: org.id, name: "CLI Token" },
    });
    expect(createTokenRes.status).toBe(201);
    const { token, credential } = await createTokenRes.json<{
      token: string;
      credential: { id: string; prefix: string };
    }>();
    expect(token.startsWith("btg_")).toBe(true);

    // Token authenticates REST API and attributes human actions to the user
    const projRes = await req("/api/projects", {
      method: "POST",
      token,
      bodyJson: { name: "Token Project", key: "TKN" },
    });
    expect(projRes.status).toBe(201);
    const proj = await projRes.json<Project>();

    const taskRes = await req("/api/tasks", {
      method: "POST",
      token,
      headers: { "X-Bitig-Actor": "spoofed-actor" },
      bodyJson: { projectId: proj.id, title: "Attributed task" },
    });
    expect(taskRes.status).toBe(201);
    const task = await taskRes.json<Task>();
    expect(task.createdBy).toBe("Dev User");
    expect(task.activity?.[0]?.actor).toBe("Dev User");
    expect(task.activity?.[0]?.userId).toBe(user.profile.id);

    const commentRes = await req(`/api/tasks/${task.id}/comments`, {
      method: "POST",
      token,
      bodyJson: {
        body: "Hello from token",
        authorType: "agent",
        author: "spoofed",
        authorId: "01940000-0000-7000-8000-000000000999",
      },
    });
    expect(commentRes.status).toBe(201);
    const comment = await commentRes.json<Comment>();
    expect(comment.authorType).toBe("human");
    expect(comment.author).toBe("Dev User");
    expect(comment.authorId).toBe(user.profile.id);

    // Revoking token immediately stops it from working
    const revokeRes = await req(`/api/me/tokens/${credential.id}`, {
      method: "DELETE",
      cookie: user.cookie,
    });
    expect(revokeRes.status).toBe(204);
    expect((await req("/api/projects", { token })).status).toBe(401);
  });

  it("supports profile updates, verified email change, and soft-delete account deletion", async () => {
    const user = await registerAndVerify({
      email: "profile@bitig.test",
      username: "profuser",
      displayName: "Original Name",
      organisationName: "Solo Org",
    });

    // Update profile
    const patchRes = await req("/api/me", {
      method: "PATCH",
      cookie: user.cookie,
      bodyJson: {
        displayName: "Updated Name",
        username: "profuser2",
        avatarUrl: "https://example.com/avatar.png",
      },
    });
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json<{ user: User }>();
    expect(patched.user.displayName).toBe("Updated Name");
    expect(patched.user.username).toBe("profuser2");
    expect(patched.user.avatarUrl).toBe("https://example.com/avatar.png");

    // Change email via verification code
    const emailReq = await req("/api/me/email", {
      method: "POST",
      cookie: user.cookie,
      bodyJson: { email: "newemail@bitig.test" },
    });
    expect(emailReq.status).toBe(200);
    const emailCode = mailer.extractLastCode("newemail@bitig.test");
    expect(emailCode).toMatch(/^\d{6}$/);

    const emailVerify = await req("/api/me/email/verify", {
      method: "POST",
      cookie: user.cookie,
      bodyJson: { email: "newemail@bitig.test", code: emailCode },
    });
    expect(emailVerify.status).toBe(200);
    const emailUpdated = await emailVerify.json<{ user: User }>();
    expect(emailUpdated.user.email).toBe("newemail@bitig.test");

    // Soft-delete account
    const delCodeRes = await req("/api/me/delete/code", {
      method: "POST",
      cookie: user.cookie,
    });
    expect(delCodeRes.status).toBe(200);
    const delCode = mailer.extractLastCode("newemail@bitig.test");
    expect(delCode).toMatch(/^\d{6}$/);

    const delConfirm = await req("/api/me/delete/confirm", {
      method: "POST",
      cookie: user.cookie,
      bodyJson: { code: delCode },
    });
    expect(delConfirm.status).toBe(204);

    // Session is now invalid, and the email/username are freed for re-registration
    expect((await req("/api/me", { cookie: user.cookie })).status).toBe(401);
    const reregistered = await registerAndVerify({
      email: "newemail@bitig.test",
      username: "profuser2",
      displayName: "Reborn User",
    });
    expect(reregistered.profile.username).toBe("profuser2");
  });

  it("enforces platform-admin permissions on /api/admin/* and protects the last admin", async () => {
    const regular = await registerAndVerify({
      email: "regular@bitig.test",
      username: "regular",
      displayName: "Regular User",
      organisationName: "Regular Org",
    });

    // Regular user gets 403 on /api/admin/users
    expect((await req("/api/admin/users", { cookie: regular.cookie })).status).toBe(403);

    // Bootstrap admin can list users, create users, and inspect organisations
    const listRes = await req("/api/admin/users", {
      headers: { Authorization: TEST_AUTH_HEADER },
    });
    expect(listRes.status).toBe(200);
    const listBody = await listRes.json<{ users: (User & { orgCount: number })[]; total: number }>();
    expect(listBody.total).toBeGreaterThanOrEqual(2);

    const createRes = await req("/api/admin/users", {
      method: "POST",
      headers: { Authorization: TEST_AUTH_HEADER },
      bodyJson: {
        email: "invited-by-admin@bitig.test",
        username: "admincreated",
        displayName: "Admin Created",
        platformRole: "user",
      },
    });
    expect(createRes.status).toBe(201);
    expect(mailer.extractLastCode("invited-by-admin@bitig.test")).toMatch(/^\d{6}$/);

    // Cannot demote or delete the last platform admin
    const bootstrapAdmin = listBody.users.find((u) => u.email === TEST_BOOTSTRAP_EMAIL);
    expect(bootstrapAdmin).toBeDefined();
    const adminId = bootstrapAdmin?.id ?? "";
    expect(
      (
        await req(`/api/admin/users/${adminId}`, {
          method: "PATCH",
          headers: { Authorization: TEST_AUTH_HEADER },
          bodyJson: { platformRole: "user" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req(`/api/admin/users/${adminId}`, {
          method: "DELETE",
          headers: { Authorization: TEST_AUTH_HEADER },
        })
      ).status,
    ).toBe(400);
  });
});
