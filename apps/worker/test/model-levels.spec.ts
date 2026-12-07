import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator, type ModelLevelGrid, type OrganisationRole } from "@bitig/core";
import { D1AccessTokenStore, D1OrganisationStore, D1UserStore, T3D1Store } from "@bitig/storage-d1";
import { sha256Hex } from "../src/auth-crypto";
import { createApp } from "../src/index";
import { TEST_AUTH_HEADER } from "./constants";
import { applyD1Migrations } from "./helpers/d1-migrations";

const BASE_URL = "https://bitig.test";
const GRID_PATH = `/api/orgs/${DEFAULT_ORGANISATION_ID}/model-levels`;

const app = createApp();

function request(path: string, init: { method?: string; auth?: string; body?: unknown } = {}): Promise<Response> {
  const headers = new Headers({
    Authorization: init.auth ?? TEST_AUTH_HEADER,
    Origin: BASE_URL,
    "X-Bitig-Request": "true",
  });
  if (init.body !== undefined) headers.set("Content-Type", "application/json");
  return Promise.resolve(
    app.fetch(
      new Request(`${BASE_URL}${path}`, {
        method: init.method ?? "GET",
        headers,
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      }),
      env,
    ),
  );
}

async function memberToken(role: OrganisationRole): Promise<string> {
  const suffix = defaultIdGenerator().replaceAll("-", "").slice(-12);
  const user = await new D1UserStore(env.DB).create({
    email: `${role}-${suffix}@bitig.test`,
    username: `${role}${suffix}`,
    displayName: `Org ${role}`,
  });
  await new D1OrganisationStore(env.DB).addMember(DEFAULT_ORGANISATION_ID, user.id, role);
  const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
  await new D1AccessTokenStore(env.DB).create({
    userId: user.id,
    orgId: DEFAULT_ORGANISATION_ID,
    name: `${role} token`,
    tokenHash: await sha256Hex(rawToken),
    prefix: rawToken.slice(0, 8),
  });
  return `Bearer ${rawToken}`;
}

describe("model level grid routes (BIT-296)", () => {
  beforeEach(async () => {
    await applyD1Migrations(env.DB);
    await env.DB.prepare("DELETE FROM model_levels").run();
    await env.DB.prepare("DELETE FROM run_level_models").run();
  });

  it("lets only owners read, save and suggest model levels", async () => {
    // The first owner request seeds the bootstrap admin and the default organisation.
    expect((await request(GRID_PATH)).status).toBe(200);
    for (const role of ["viewer", "editor"] as const) {
      const auth = await memberToken(role);
      expect((await request(GRID_PATH, { auth })).status).toBe(403);
      expect((await request(GRID_PATH, { method: "PUT", auth, body: { hostId: null, entries: [] } })).status).toBe(403);
      expect((await request(`${GRID_PATH}/suggest`, { method: "POST", auth, body: { hostId: null } })).status).toBe(
        403,
      );
    }
  });

  it("saves the org-wide default grid and derives each level's launch model from confirmed models only", async () => {
    const saved = await request(GRID_PATH, {
      method: "PUT",
      body: {
        hostId: null,
        entries: [
          { providerInstanceId: "claudeAgent", model: "claude-haiku", levelKey: "cheap", status: "suggested" },
          {
            providerInstanceId: "claudeAgent",
            model: "claude-opus",
            levelKey: "strong",
            status: "confirmed",
            options: [{ id: "effort", value: "high" }],
          },
          { providerInstanceId: "claudeAgent", model: "claude-opus-old", levelKey: "strong", status: "confirmed" },
        ],
      },
    });

    expect(saved.status).toBe(200);
    const grid = await saved.json<ModelLevelGrid>();
    expect(grid.entries.map((entry) => [entry.model, entry.levelKey, entry.rank, entry.status])).toEqual([
      ["claude-haiku", "cheap", 0, "suggested"],
      ["claude-opus", "strong", 0, "confirmed"],
      ["claude-opus-old", "strong", 1, "confirmed"],
    ]);
    expect(grid.catalogError).toBeDefined();
    const bindings = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).listRunLevelModels();
    expect(bindings.map((binding) => [binding.levelKey, binding.hostId, binding.selection.model])).toEqual([
      ["strong", null, "claude-opus"],
    ]);
  });

  it("refuses an unknown level, a model mapped twice and an unknown host", async () => {
    const entry = { providerInstanceId: "claudeAgent", model: "claude-opus", levelKey: "strong", status: "confirmed" };

    expect(
      (await request(GRID_PATH, { method: "PUT", body: { hostId: null, entries: [{ ...entry, levelKey: "galaxy" }] } }))
        .status,
    ).toBe(400);
    expect((await request(GRID_PATH, { method: "PUT", body: { hostId: null, entries: [entry, entry] } })).status).toBe(
      400,
    );
    expect((await request(`${GRID_PATH}?hostId=missing-host`)).status).toBe(404);
  });
});
