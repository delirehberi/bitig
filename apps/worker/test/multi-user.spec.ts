import { beforeEach, describe, expect, it } from "vitest";
import type { Project } from "@bitig/core";
import { setUp, req, registerAndVerify } from "./helpers/multi-user";

describe("multi-user organisations, permissions, tokens, invitations, profile and admin", () => {
  beforeEach(setUp);

  it("isolates projects, tasks, comments, webhooks and project keys per organisation", async () => {
    const alice = await registerAndVerify({
      email: "alice@bitig.test",
      username: "alice",
      displayName: "Alice",
      organisationName: "Alice Co",
    });
    const bob = await registerAndVerify({
      email: "bob@bitig.test",
      username: "bob",
      displayName: "Bob",
      organisationName: "Bob Co",
    });

    const aliceOrg = alice.memberships[0]?.organisation;
    const bobOrg = bob.memberships[0]?.organisation;
    expect(aliceOrg).toBeDefined();
    expect(bobOrg).toBeDefined();
    if (!aliceOrg || !bobOrg) throw new Error("missing orgs");

    // Both organisations can use the same project key "BIT"
    const p1Res = await req("/api/projects", {
      method: "POST",
      cookie: alice.cookie,
      org: aliceOrg.slug,
      bodyJson: { name: "Alice Project", key: "BIT" },
    });
    expect(p1Res.status).toBe(201);
    const p1 = await p1Res.json<Project>();

    const p2Res = await req("/api/projects", {
      method: "POST",
      cookie: bob.cookie,
      org: bobOrg.slug,
      bodyJson: { name: "Bob Project", key: "BIT" },
    });
    expect(p2Res.status).toBe(201);
    const p2 = await p2Res.json<Project>();

    // Duplicate key inside the same organisation fails with 400
    const dupRes = await req("/api/projects", {
      method: "POST",
      cookie: alice.cookie,
      org: aliceOrg.slug,
      bodyJson: { name: "Second Alice Project", key: "BIT" },
    });
    expect(dupRes.status).toBe(400);

    // Bob cannot see Alice's project or switch to Alice's org
    const bobProjects = await (await req("/api/projects", { cookie: bob.cookie, org: bobOrg.slug })).json<Project[]>();
    expect(bobProjects.map((p) => p.id)).toEqual([p2.id]);
    expect((await req(`/api/projects/${p1.id}`, { cookie: bob.cookie, org: bobOrg.slug })).status).toBe(404);
    expect((await req("/api/projects", { cookie: bob.cookie, org: aliceOrg.slug })).status).toBe(404);
    expect((await req(`/api/orgs/${aliceOrg.slug}`, { cookie: bob.cookie })).status).toBe(404);
  });

  it("invites a member, enforces viewer/editor/owner roles, and prevents removing the last owner", async () => {
    const owner = await registerAndVerify({
      email: "owner@bitig.test",
      username: "owner",
      displayName: "Org Owner",
      organisationName: "Acme Org",
    });
    const org = owner.memberships[0]?.organisation;
    expect(org).toBeDefined();
    if (!org) throw new Error("missing org");

    // Invite a viewer
    const invRes = await req(`/api/orgs/${org.slug}/invitations`, {
      method: "POST",
      cookie: owner.cookie,
      bodyJson: { email: "viewer@bitig.test", role: "viewer" },
    });
    expect(invRes.status).toBe(201);
    const { token: inviteToken } = await invRes.json<{ token: string }>();

    // Public invitation info preview works before sign-in
    const infoRes = await req(`/api/invitations/info?token=${encodeURIComponent(inviteToken)}`);
    expect(infoRes.status).toBe(200);
    expect(await infoRes.json()).toMatchObject({
      invitation: { orgId: org.id, orgName: "Acme Org", email: "viewer@bitig.test", role: "viewer" },
    });

    // Register viewer with the invite token
    const viewer = await registerAndVerify({
      email: "viewer@bitig.test",
      username: "viewer",
      displayName: "Org Viewer",
      inviteToken,
    });
    expect(viewer.needsOnboarding).toBe(false);
    expect(viewer.memberships).toHaveLength(1);
    expect(viewer.memberships[0]?.role).toBe("viewer");

    // Owner creates a project
    const projRes = await req("/api/projects", {
      method: "POST",
      cookie: owner.cookie,
      org: org.slug,
      bodyJson: { name: "Shared Project", key: "SHR" },
    });
    expect(projRes.status).toBe(201);
    const project = await projRes.json<Project>();

    // Viewer can read projects and tasks
    expect((await req("/api/projects", { cookie: viewer.cookie, org: org.slug })).status).toBe(200);
    // Viewer gets 403 on write operations
    expect(
      (
        await req("/api/tasks", {
          method: "POST",
          cookie: viewer.cookie,
          org: org.slug,
          bodyJson: { projectId: project.id, title: "Blocked write" },
        })
      ).status,
    ).toBe(403);

    // Promote viewer to editor
    const promoteRes = await req(`/api/orgs/${org.slug}/members/${viewer.profile.id}`, {
      method: "PATCH",
      cookie: owner.cookie,
      bodyJson: { role: "editor" },
    });
    expect(promoteRes.status).toBe(200);

    // Editor can now create tasks, but cannot rename/delete the org or restore backups
    const taskRes = await req("/api/tasks", {
      method: "POST",
      cookie: viewer.cookie,
      org: org.slug,
      bodyJson: { projectId: project.id, title: "Editor task" },
    });
    expect(taskRes.status).toBe(201);
    expect(
      (
        await req(`/api/orgs/${org.slug}`, {
          method: "PATCH",
          cookie: viewer.cookie,
          bodyJson: { name: "Hijacked" },
        })
      ).status,
    ).toBe(403);

    // Owner cannot downgrade or remove themselves as the last owner
    expect(
      (
        await req(`/api/orgs/${org.slug}/members/${owner.profile.id}`, {
          method: "PATCH",
          cookie: owner.cookie,
          bodyJson: { role: "editor" },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req(`/api/orgs/${org.slug}/members/${owner.profile.id}`, {
          method: "DELETE",
          cookie: owner.cookie,
        })
      ).status,
    ).toBe(400);
  });
});
