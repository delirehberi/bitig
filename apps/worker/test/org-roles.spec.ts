import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, ROLE_TEMPLATE_SEEDS, type RoleTemplateSeed } from "@bitig/core";
import { D1OrgRoleStore } from "@bitig/storage-d1";
import { createApp } from "../src/index";
import { TEST_AUTH_HEADER, TEST_MCP_AUTH_HEADER } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";

const BASE_URL = "https://bitig.test";
const ROLES_PATH = `/api/orgs/${DEFAULT_ORGANISATION_ID}/roles`;
const REVIEWER_SLUG = "code-reviewer";
const UPSTREAM_PROMPT = "Review with tests.";

interface RoleResponse {
  readonly slug: string;
  readonly customized: boolean;
  readonly updateAvailable: boolean;
  readonly forkedFromVersion: number;
  readonly overriddenFields: string[];
  readonly content: { systemPrompt: string; capabilities: string[] };
  readonly autonomy: string;
  readonly updateChanges: { field: string; overridden: boolean }[];
}

const app = createApp({});

function request(path: string, init: RequestInit = {}): Promise<Response> {
  return Promise.resolve(
    app.request(
      `${BASE_URL}${path}`,
      { ...init, headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" } },
      env,
    ),
  );
}

async function roleFor(slug: string): Promise<RoleResponse> {
  const response = await request(ROLES_PATH);
  expect(response.status).toBe(200);
  const body = await response.json<{ roles: RoleResponse[] }>();
  const role = body.roles.find((candidate) => candidate.slug === slug);
  if (!role) throw new Error(`role ${slug} missing from ${ROLES_PATH}`);
  return role;
}

const REVIEWER_VERSION = ROLE_TEMPLATE_SEEDS.find((seed) => seed.slug === REVIEWER_SLUG)?.version ?? 0;

/** Publishes the reviewer template's next version, as a deploy with a bumped seed would. */
async function bumpReviewerTemplate(): Promise<void> {
  const seeds: RoleTemplateSeed[] = ROLE_TEMPLATE_SEEDS.map((seed) =>
    seed.slug === REVIEWER_SLUG
      ? {
          ...seed,
          version: seed.version + 1,
          content: {
            ...seed.content,
            systemPrompt: UPSTREAM_PROMPT,
            capabilities: [...seed.content.capabilities, "test-coverage"],
          },
        }
      : seed,
  );
  await new D1OrgRoleStore(env.DB, DEFAULT_ORGANISATION_ID).syncTemplates(seeds, Date.now());
}

describe("organisation roles (BIT-229)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.batch(
      ["DELETE FROM org_roles", "DELETE FROM role_template_versions", "DELETE FROM role_templates"].map((sql) =>
        env.DB.prepare(sql),
      ),
    );
  });

  it("shows the five seeded templates, none customised and none with an update", async () => {
    const response = await request(ROLES_PATH);
    expect(response.status).toBe(200);
    const body = await response.json<{ roles: RoleResponse[] }>();
    expect(body.roles.map((role) => role.slug).sort()).toEqual(ROLE_TEMPLATE_SEEDS.map((seed) => seed.slug).sort());
    for (const role of body.roles) {
      expect(role).toMatchObject({ customized: false, updateAvailable: false, updateChanges: [] });
    }
  });

  it("stores an edit as an override and resets it to the template", async () => {
    const seed = ROLE_TEMPLATE_SEEDS.find((candidate) => candidate.slug === REVIEWER_SLUG);
    const edited = await request(`${ROLES_PATH}/${REVIEWER_SLUG}`, {
      method: "PATCH",
      body: JSON.stringify({ systemPrompt: "Review strictly.", autonomy: "autonomous" }),
    });
    expect(edited.status).toBe(200);
    expect(await roleFor(REVIEWER_SLUG)).toMatchObject({
      customized: true,
      overriddenFields: ["systemPrompt"],
      autonomy: "autonomous",
      content: { systemPrompt: "Review strictly." },
    });

    const reset = await request(`${ROLES_PATH}/${REVIEWER_SLUG}/reset`, { method: "POST" });
    expect(reset.status).toBe(200);
    expect(await roleFor(REVIEWER_SLUG)).toMatchObject({
      customized: false,
      overriddenFields: [],
      autonomy: "supervised",
      content: { systemPrompt: seed?.content.systemPrompt },
    });
  });

  it("reports the upstream diff after a template bump and clears it on merge", async () => {
    await request(`${ROLES_PATH}/${REVIEWER_SLUG}`, {
      method: "PATCH",
      body: JSON.stringify({ systemPrompt: "Review strictly." }),
    });
    await bumpReviewerTemplate();

    const pending = await roleFor(REVIEWER_SLUG);
    expect(pending).toMatchObject({ updateAvailable: true, forkedFromVersion: REVIEWER_VERSION });
    expect(pending.updateChanges).toEqual([
      expect.objectContaining({ field: "systemPrompt", overridden: true }),
      expect.objectContaining({ field: "capabilities", overridden: false }),
    ]);

    const merged = await request(`${ROLES_PATH}/${REVIEWER_SLUG}/merge`, { method: "POST" });
    expect(merged.status).toBe(200);
    expect(await roleFor(REVIEWER_SLUG)).toMatchObject({
      updateAvailable: false,
      forkedFromVersion: REVIEWER_VERSION + 1,
      overriddenFields: ["systemPrompt"],
      content: { systemPrompt: "Review strictly." },
    });
  });

  it("hides a dismissed update until a newer version arrives", async () => {
    await bumpReviewerTemplate();
    const ignored = await request(`${ROLES_PATH}/${REVIEWER_SLUG}/ignore`, { method: "POST" });
    expect(ignored.status).toBe(200);
    expect((await roleFor(REVIEWER_SLUG)).updateAvailable).toBe(false);
  });

  it("rejects an empty edit, an unknown template and an unknown action", async () => {
    expect((await request(`${ROLES_PATH}/${REVIEWER_SLUG}`, { method: "PATCH", body: "{}" })).status).toBe(400);
    expect(
      (await request(`${ROLES_PATH}/no-such-role`, { method: "PATCH", body: JSON.stringify({ name: "x" }) })).status,
    ).toBe(404);
    expect((await request(`${ROLES_PATH}/${REVIEWER_SLUG}/delete`, { method: "POST" })).status).toBe(404);
  });

  it("exposes the roles to MCP clients through the read-only list_org_roles tool", async () => {
    const response = await app.request(
      `${BASE_URL}/mcp`,
      {
        method: "POST",
        headers: {
          Authorization: TEST_MCP_AUTH_HEADER,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "list_org_roles", arguments: {} },
        }),
      },
      env,
    );
    const text = await response.text();
    expect(text).not.toContain('"isError":true');
    expect(text).toContain(REVIEWER_SLUG);
  });
});
