import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ORGANISATION_ID,
  ROLE_TEMPLATE_SEEDS,
  defaultOrgRoleRecord,
  applyRoleEdit,
  type RoleTemplateSeed,
} from "@bitig/core";
import migration from "../migrations/0042_futuristic_darkhawk.sql?raw";
import { D1OrgRoleStore } from "./org-role-store";

/** Minimal organisations table, then the role migration on top, as the other D1 store tests do. */
const SETUP = [
  "DROP TABLE IF EXISTS `org_roles`",
  "DROP TABLE IF EXISTS `role_template_versions`",
  "DROP TABLE IF EXISTS `role_templates`",
  "DROP TABLE IF EXISTS `organisations`",
  "CREATE TABLE `organisations` (`id` text PRIMARY KEY NOT NULL, `name` text NOT NULL, `slug` text NOT NULL, `created_at` integer NOT NULL, `updated_at` integer NOT NULL, `deleted_at` integer)",
];

function statementsOf(sqlText: string): string[] {
  return sqlText
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
}

const OTHER_ORG_ID = "01a10000-0000-7000-8000-000000000002";
const NOW = Date.parse("2026-12-01T00:00:00.000Z");
const LATER = Date.parse("2026-12-02T00:00:00.000Z");

function requireValue<T>(value: T | null | undefined, label: string): T {
  if (value === null || value === undefined) throw new Error(`missing ${label}`);
  return value;
}

function bumped(seed: RoleTemplateSeed, version: number, prompt: string): RoleTemplateSeed {
  return { ...seed, version, content: { ...seed.content, systemPrompt: prompt } };
}

describe("D1OrgRoleStore", () => {
  beforeEach(async () => {
    await env.DB.batch([...SETUP, ...statementsOf(migration)].map((sql) => env.DB.prepare(sql)));
    await env.DB.prepare(
      "INSERT INTO organisations (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)",
    )
      .bind(
        DEFAULT_ORGANISATION_ID, "Default", "default", NOW, NOW,
        OTHER_ORG_ID, "Other", "other", NOW, NOW,
      )
      .run();
  });

  it("seeds the five templates once and keeps a snapshot per version", async () => {
    const store = new D1OrgRoleStore(env.DB, DEFAULT_ORGANISATION_ID);
    await store.syncTemplates(ROLE_TEMPLATE_SEEDS, NOW);
    await store.syncTemplates(ROLE_TEMPLATE_SEEDS, LATER);

    const templates = await store.listTemplates();
    expect(templates.map((template) => template.slug).sort()).toEqual(
      ROLE_TEMPLATE_SEEDS.map((seed) => seed.slug).sort(),
    );
    const first = requireValue(templates[0], "first template");
    expect(await store.getTemplateVersion(first.id, first.version)).toEqual(first.content);
  });

  it("applies a version bump and keeps the old version's content for the diff", async () => {
    const store = new D1OrgRoleStore(env.DB, DEFAULT_ORGANISATION_ID);
    await store.syncTemplates(ROLE_TEMPLATE_SEEDS, NOW);
    const reviewerSeed = requireValue(
      ROLE_TEMPLATE_SEEDS.find((seed) => seed.slug === "code-reviewer"),
      "reviewer seed",
    );
    const bumpedSeeds = ROLE_TEMPLATE_SEEDS.map((seed) =>
      seed.slug === "code-reviewer" ? bumped(seed, seed.version + 1, "Review with tests.") : seed,
    );
    await store.syncTemplates(bumpedSeeds, LATER);

    const reviewer = requireValue(
      (await store.listTemplates()).find((template) => template.slug === "code-reviewer"),
      "reviewer template",
    );
    expect(reviewer.version).toBe(reviewerSeed.version + 1);
    expect(reviewer.content.systemPrompt).toBe("Review with tests.");
    expect((await store.getTemplateVersion(reviewer.id, reviewerSeed.version))?.systemPrompt).toBe(reviewerSeed.content.systemPrompt);
  });

  it("saves an org role as overrides and reads it back, scoped to its organisation", async () => {
    const store = new D1OrgRoleStore(env.DB, DEFAULT_ORGANISATION_ID);
    await store.syncTemplates(ROLE_TEMPLATE_SEEDS, NOW);
    const template = requireValue((await store.listTemplates())[0], "template");

    const edited = applyRoleEdit(defaultOrgRoleRecord(DEFAULT_ORGANISATION_ID, template), template, {
      name: "Strict Reviewer",
      autonomy: "autonomous",
      budgetTokens: 1000,
    });
    await store.saveRecord(edited, NOW);
    await store.saveRecord(applyRoleEdit(edited, template, { name: "Renamed" }), LATER);

    const records = await store.listRecords();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      templateId: template.id,
      customized: true,
      forkedFromVersion: template.version,
      autonomy: "autonomous",
      budgetTokens: 1000,
    });
    expect(records[0]?.overrides.name).toBe("Renamed");

    const otherStore = new D1OrgRoleStore(env.DB, OTHER_ORG_ID);
    expect(await otherStore.listRecords()).toEqual([]);
  });
});
