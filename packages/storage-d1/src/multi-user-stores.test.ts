import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "@bitig/core";
import { D1Storage } from "./d1-storage";
import { D1UserStore } from "./user-store";
import { D1OrganisationStore } from "./organisation-store";
import { D1SessionStore } from "./session-store";
import { D1AuthCodeStore } from "./auth-code-store";
import { D1AccessTokenStore } from "./access-token-store";
import { D1InvitationStore } from "./invitation-store";
import { MULTI_USER_SCHEMA } from "./test-helpers/multi-user-schema";

describe("D1 multi-user stores and org isolation", () => {
  beforeEach(async () => {
    await env.DB.batch(MULTI_USER_SCHEMA.map((sql) => env.DB.prepare(sql)));
  });

  it("manages users, organisations, memberships, sessions, auth codes, invitations, and access tokens", async () => {
    const userStore = new D1UserStore(env.DB);
    const orgStore = new D1OrganisationStore(env.DB);
    const sessionStore = new D1SessionStore(env.DB);
    const authCodeStore = new D1AuthCodeStore(env.DB);
    const tokenStore = new D1AccessTokenStore(env.DB);
    const inviteStore = new D1InvitationStore(env.DB);

    const alice = await userStore.create({
      email: "Alice@Example.com",
      username: "alice",
      displayName: "Alice",
      platformRole: "admin",
    });
    expect(alice.email).toBe("alice@example.com");

    const bob = await userStore.create({
      email: "bob@example.com",
      username: "bob",
      displayName: "Bob",
      platformRole: "user",
    });

    // Cannot demote last admin
    await expect(userStore.update(alice.id, { platformRole: "user" })).rejects.toBeInstanceOf(ValidationError);

    // Create organisation
    const org = await orgStore.create({ name: "Acme", slug: "acme" }, alice.id);
    expect(org.slug).toBe("acme");
    await expect(orgStore.create({ name: "Acme 2", slug: "acme" }, alice.id)).rejects.toBeInstanceOf(ValidationError);

    // Cannot remove last owner
    await expect(orgStore.removeMember(org.id, alice.id)).rejects.toBeInstanceOf(ValidationError);

    // Invite Bob and accept
    const invite = await inviteStore.create({
      orgId: org.id,
      email: bob.email,
      role: "editor",
      tokenHash: "invite-hash-1",
      invitedBy: alice.id,
    });
    const lookedUpInvite = await inviteStore.getByTokenHash("invite-hash-1");
    expect(lookedUpInvite?.orgSlug).toBe("acme");

    const accepted = await inviteStore.accept(invite.id);
    expect(accepted?.acceptedAt).toBeDefined();
    await orgStore.addMember(org.id, bob.id, "editor");

    const members = await orgStore.listMembers(org.id);
    expect(members).toHaveLength(2);

    // Sessions
    const session = await sessionStore.create({
      id: "sess-hash-1",
      userId: alice.id,
      expiresAt: Date.now() + 60_000,
      userAgent: "TestAgent/1.0",
      ip: "127.0.0.1",
    });
    expect(session.userId).toBe(alice.id);
    const withUser = await sessionStore.getWithUser("sess-hash-1");
    expect(withUser?.user.email).toBe("alice@example.com");

    // Auth codes
    await authCodeStore.issue({
      email: "alice@example.com",
      codeHash: "correct-hash",
      purpose: "sign_in",
    });
    const badVerify = await authCodeStore.verifyAndConsume({
      email: "alice@example.com",
      codeHash: "wrong-hash",
    });
    expect(badVerify).toEqual({ ok: false, reason: "invalid" });

    const goodVerify = await authCodeStore.verifyAndConsume({
      email: "alice@example.com",
      codeHash: "correct-hash",
    });
    expect(goodVerify.ok).toBe(true);

    // Replay fails
    const replayVerify = await authCodeStore.verifyAndConsume({
      email: "alice@example.com",
      codeHash: "correct-hash",
    });
    expect(replayVerify).toEqual({ ok: false, reason: "invalid" });

    // Access tokens
    const token = await tokenStore.create({
      userId: bob.id,
      orgId: org.id,
      name: "Bob Laptop",
      tokenHash: "tok-hash-bob",
      prefix: "btg_1234",
    });
    expect(token.name).toBe("Bob Laptop");

    const verified = await tokenStore.verifyByHash("tok-hash-bob");
    expect(verified?.user.id).toBe(bob.id);
    expect(verified?.orgId).toBe(org.id);
    expect(verified?.orgRole).toBe("editor");

    await tokenStore.revokeAllForUserInOrg(bob.id, org.id);
    expect(await tokenStore.verifyByHash("tok-hash-bob")).toBeNull();
  });

  it("round-trips the NIP-05 identifier through the user and session stores", async () => {
    const userStore = new D1UserStore(env.DB);
    const sessionStore = new D1SessionStore(env.DB);
    const carol = await userStore.create({
      email: "carol@example.com",
      username: "carol",
      displayName: "Carol",
      platformRole: "admin",
      nip05: "Carol@Example.com",
    });
    expect(carol.nip05).toBe("carol@example.com");
    expect((await userStore.getById(carol.id))?.nip05).toBe("carol@example.com");

    await sessionStore.create({ id: "sess-nip05", userId: carol.id, expiresAt: Date.now() + 60_000 });
    expect((await sessionStore.getWithUser("sess-nip05"))?.user.nip05).toBe("carol@example.com");

    const cleared = await userStore.update(carol.id, { nip05: null });
    expect(cleared.nip05).toBeUndefined();
    expect((await userStore.getById(carol.id))?.nip05).toBeUndefined();
  });

  it("isolates projects, tasks, comments, and duplicate project keys across organisations", async () => {
    const orgA = "01a10000-0000-7000-8000-0000000000a1";
    const orgB = "01a10000-0000-7000-8000-0000000000b2";

    const storageA = new D1Storage({ db: env.DB, orgId: orgA });
    const storageB = new D1Storage({ db: env.DB, orgId: orgB });

    // Both orgs can create a project with the same key 'BIT'
    const projA = await storageA.createProject({ name: "Bitig A", key: "BIT" });
    const projB = await storageB.createProject({ name: "Bitig B", key: "BIT" });
    expect(projA.key).toBe("BIT");
    expect(projB.key).toBe("BIT");

    // Org A only sees projA; Org B only sees projB
    expect((await storageA.getProjects()).map((p) => p.id)).toEqual([projA.id]);
    expect((await storageB.getProjects()).map((p) => p.id)).toEqual([projB.id]);
    expect(await storageA.getProject(projB.id)).toBeNull();

    // Tasks and comments in Org A are invisible to Org B
    const taskA = await storageA.saveTask(
      { projectId: projA.id, title: "Secret Task A" },
      { actor: "Alice", userId: "01a10000-0000-7000-8000-000000000000" },
    );
    const commentA = await storageA.addComment(
      { taskId: taskA.id, body: "Secret Comment", authorType: "human", author: "Alice" },
      { actor: "Alice", userId: "01a10000-0000-7000-8000-000000000000" },
    );
    expect(commentA.authorId).toBe("01a10000-0000-7000-8000-000000000000");

    expect(await storageB.getTask(taskA.id)).toBeNull();
    expect(await storageB.getTasks()).toEqual([]);
    expect(await storageB.getTasks({ projectId: projA.id })).toEqual([]);
    expect(await storageB.getComments(taskA.id)).toEqual([]);
    await expect(storageB.updateTask(taskA.id, { title: "Hijacked" })).rejects.toBeInstanceOf(NotFoundError);
    await expect(storageB.deleteTask(taskA.id)).rejects.toBeInstanceOf(NotFoundError);
    await expect(storageB.deleteComment(commentA.id)).rejects.toBeInstanceOf(NotFoundError);
  });
});
