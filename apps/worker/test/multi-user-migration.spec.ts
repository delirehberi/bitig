import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import type { Comment, Project, Task } from "@bitig/core";
import { TEST_BOOTSTRAP_EMAIL } from "./constants";
import { dropAllTables, runStatements } from "./helpers/d1-migrations";
import legacySchema from "./helpers/legacy-single-user-schema.sql?raw";
import legacyUpgrade from "./helpers/legacy-single-user-upgrade.sql?raw";
import { cookiePair, mailer, setUp, req, registerAndVerify } from "./helpers/multi-user";

describe("multi-user organisations, permissions, tokens, invitations, profile and admin", () => {
  beforeEach(setUp);

  it("migrates an existing single-user D1 schema in-place into Default Organisation without losing any data", async () => {
    // 1. Simulate the pre-0020 single-user schema (no org_id on projects, no author_id on comments)
    await dropAllTables(env.DB);
    await runStatements(env.DB, legacySchema);

    const legacyProjectId = "01a14ecf-281e-7436-8c52-a524c5fabc2f";
    const legacyTaskId = "01a15b6b-1111-7000-8000-000000000041";
    const legacyCommentId = "01a15b6b-2222-7000-8000-000000000042";
    const legacyMcpTokenId = "01a15b6b-3333-7000-8000-000000000043";
    const now = 1791723553130;
    const futureExpiry = Date.now() + 14 * 24 * 60 * 60 * 1000;

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO `projects` (`id`, `name`, `description`, `kind`, `key`, `created_at`, `updated_at`) VALUES (?, 'Bitig Production', 'Existing prod project', 'internal', 'BIT', ?, ?)",
      ).bind(legacyProjectId, now, now),
      env.DB.prepare(
        "INSERT INTO `tasks` (`id`, `project_id`, `title`, `description`, `status`, `number`, `created_at`, `updated_at`) VALUES (?, ?, 'Multi User', 'Umbrella task', 'in_progress', 41, ?, ?)",
      ).bind(legacyTaskId, legacyProjectId, now, now),
      env.DB.prepare(
        "INSERT INTO `comments` (`id`, `task_id`, `body`, `author_type`, `author`, `created_at`) VALUES (?, ?, 'Legacy comment', 'human', 'Emre', ?)",
      ).bind(legacyCommentId, legacyTaskId, now),
      env.DB.prepare(
        "INSERT INTO `t3_connections` (`id`, `mcp_url`, `issuer`, `client_id`, `encrypted_access_token`, `token_iv`, `scope`, `expires_at`, `connected_at`, `updated_at`) VALUES ('default', 'https://t3.prod.test/mcp', 'https://t3.prod.test', 'client-prod', 'cipher', 'iv', 'mcp:tools', ?, ?, ?)",
      ).bind(futureExpiry, now, now),
      env.DB.prepare(
        "INSERT INTO `mcp_tokens` (`id`, `label`, `transport`, `digest`, `created_at`, `expires_at`, `revoked_at`) VALUES (?, 'Prod Claude Desktop', 'bearer', 'prod-digest-hex', '2026-11-01T00:00:00.000Z', NULL, NULL)",
      ).bind(legacyMcpTokenId),
    ]);

    // 2. Apply the 0020_multi_user.sql migration statements in-place
    await req("/api/auth/code", { method: "POST", bodyJson: { email: TEST_BOOTSTRAP_EMAIL } });
    await runStatements(env.DB, legacyUpgrade);

    // 3. Sign in as bootstrap admin and verify existing project, task, comment, t3_connections, and mcp_tokens are bound to Default Organisation
    await req("/api/auth/code", { method: "POST", bodyJson: { email: TEST_BOOTSTRAP_EMAIL } });
    const adminCode = mailer.extractLastCode(TEST_BOOTSTRAP_EMAIL);
    const verifyRes = await req("/api/auth/verify", {
      method: "POST",
      bodyJson: { email: TEST_BOOTSTRAP_EMAIL, code: adminCode },
    });
    expect(verifyRes.status).toBe(200);
    const adminCookie = cookiePair(verifyRes);

    const projectsRes = await req("/api/projects", { cookie: adminCookie });
    expect(projectsRes.status).toBe(200);
    const projects = await projectsRes.json<Project[]>();
    expect(projects.map((p) => p.id)).toContain(legacyProjectId);
    expect(projects.find((p) => p.id === legacyProjectId)?.name).toBe("Bitig Production");
    expect(projects.find((p) => p.id === legacyProjectId)?.key).toBe("BIT");

    const tasksRes = await req(`/api/tasks?projectId=${legacyProjectId}`, { cookie: adminCookie });
    expect(tasksRes.status).toBe(200);
    const tasks = await tasksRes.json<Task[]>();
    expect(tasks.map((t) => t.id)).toEqual([legacyTaskId]);

    const commentsRes = await req(`/api/tasks/${legacyTaskId}/comments`, { cookie: adminCookie });
    expect(commentsRes.status).toBe(200);
    const comments = await commentsRes.json<Comment[]>();
    expect(comments.map((c) => c.id)).toEqual([legacyCommentId]);
    expect(comments[0]?.body).toBe("Legacy comment");

    const t3ConnRes = await req("/api/t3/connection", { cookie: adminCookie });
    expect(t3ConnRes.status).toBe(200);
    const t3Conn = await t3ConnRes.json<{ connected: boolean; mcpUrl?: string }>();
    expect(t3Conn.connected).toBe(true);
    expect(t3Conn.mcpUrl).toBe("https://t3.prod.test/mcp");

    const mcpTokensRes = await req("/api/mcp-tokens", { cookie: adminCookie });
    expect(mcpTokensRes.status).toBe(200);
    const mcpTokens = await mcpTokensRes.json<{ id: string; label: string }[]>();
    expect(mcpTokens.map((t) => t.id)).toEqual([legacyMcpTokenId]);
    expect(mcpTokens[0]?.label).toBe("Prod Claude Desktop");

    // 4. Verify another organisation does not see Default Organisation's t3_connections or mcp_tokens
    const otherUser = await registerAndVerify({
      email: "other-org@bitig.test",
      username: "otherorguser",
      displayName: "Other Org User",
      organisationName: "Separate Org",
    });
    const otherOrgSlug = otherUser.memberships[0]?.organisation.slug ?? "";
    const otherT3Res = await req("/api/t3/connection", { cookie: otherUser.cookie, org: otherOrgSlug });
    expect(otherT3Res.status).toBe(200);
    expect(await otherT3Res.json()).toEqual({ connected: false });

    const otherMcpRes = await req("/api/mcp-tokens", { cookie: otherUser.cookie, org: otherOrgSlug });
    expect(otherMcpRes.status).toBe(200);
    expect(await otherMcpRes.json()).toEqual([]);
  });
});
