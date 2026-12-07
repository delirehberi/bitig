import { and, eq } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import {
  RoleTemplateContentSchema,
  defaultIdGenerator,
  type OrgRoleRecord,
  type RoleRoutingSettings,
  type RoleTransitionSettings,
  type RoleOverrides,
  type RoleTemplate,
  type RoleTemplateContent,
  type RoleTemplateSeed,
} from "@bitig/core";
import { orgRoleRouting, orgRoleTransitions, orgRoles, roleTemplateVersions, roleTemplates } from "./org-role-schema";

type RoleTemplateRow = typeof roleTemplates.$inferSelect;
type OrgRoleRow = typeof orgRoles.$inferSelect;

function toTemplate(row: RoleTemplateRow): RoleTemplate {
  return {
    id: row.id,
    slug: row.slug,
    version: row.version,
    content: RoleTemplateContentSchema.parse({
      name: row.name,
      description: row.description,
      systemPrompt: row.systemPrompt,
      capabilities: row.capabilities,
      toolAllowlist: row.toolAllowlist,
      defaultRunProfile: row.defaultRunProfile,
      handoffTargets: row.handoffTargets,
    }),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function toTemplateColumns(content: RoleTemplateContent) {
  return {
    name: content.name,
    description: content.description,
    systemPrompt: content.systemPrompt,
    capabilities: content.capabilities,
    toolAllowlist: content.toolAllowlist,
    defaultRunProfile: content.defaultRunProfile,
    handoffTargets: content.handoffTargets,
  };
}

function toRecord(row: OrgRoleRow): OrgRoleRecord {
  const overrides: RoleOverrides = {
    name: row.name,
    description: row.description,
    systemPrompt: row.systemPrompt,
    capabilities: row.capabilities,
    toolAllowlist: row.toolAllowlist,
    defaultRunProfile: row.defaultRunProfile,
    handoffTargets: row.handoffTargets,
  };
  return {
    orgId: row.orgId,
    templateId: row.templateId,
    forkedFromVersion: row.forkedFromVersion,
    ignoredVersion: row.ignoredVersion,
    customized: row.customized,
    overrides,
    autonomy: row.autonomy,
    budgetTokens: row.budgetTokens,
  };
}

/**
 * D1 store for role templates and one organisation's roles (#BIT-229). Scoped by `orgId` like
 * `D1WorkQueueStore`; callers resolve org membership first. Templates are global and shared.
 */
export class D1OrgRoleStore {
  private readonly db: DrizzleD1Database;
  private readonly orgId: string;

  constructor(d1: D1Database, orgId: string) {
    this.db = drizzle(d1);
    this.orgId = orgId;
  }

  /** Writes seeded templates that are missing or behind their seed version, with a snapshot per version. */
  async syncTemplates(seeds: readonly RoleTemplateSeed[], now: number): Promise<void> {
    const existing = new Map((await this.db.select().from(roleTemplates).all()).map((row) => [row.slug, row]));
    for (const seed of seeds) {
      const row = existing.get(seed.slug);
      if (row && row.version >= seed.version) continue;
      const columns = { slug: seed.slug, version: seed.version, updatedAt: now, ...toTemplateColumns(seed.content) };
      if (row) {
        await this.db.update(roleTemplates).set(columns).where(eq(roleTemplates.id, row.id));
      } else {
        await this.db.insert(roleTemplates).values({ id: seed.id, ...columns });
      }
      await this.db
        .insert(roleTemplateVersions)
        .values({ templateId: row?.id ?? seed.id, version: seed.version, content: seed.content, createdAt: now })
        .onConflictDoNothing();
    }
  }

  async listTemplates(): Promise<RoleTemplate[]> {
    const rows = await this.db.select().from(roleTemplates).orderBy(roleTemplates.slug).all();
    return rows.map(toTemplate);
  }

  /** Template content as it was at `version`, or null when that snapshot does not exist. */
  async getTemplateVersion(templateId: string, version: number): Promise<RoleTemplateContent | null> {
    const row = await this.db
      .select({ content: roleTemplateVersions.content })
      .from(roleTemplateVersions)
      .where(and(eq(roleTemplateVersions.templateId, templateId), eq(roleTemplateVersions.version, version)))
      .get();
    return row ? RoleTemplateContentSchema.parse(row.content) : null;
  }

  async listRecords(): Promise<OrgRoleRecord[]> {
    const rows = await this.db.select().from(orgRoles).where(eq(orgRoles.orgId, this.orgId)).all();
    return rows.map(toRecord);
  }

  /** Inserts or replaces this organisation's record for the template. */
  async saveRecord(record: OrgRoleRecord, now: number): Promise<OrgRoleRecord> {
    const values = {
      forkedFromVersion: record.forkedFromVersion,
      ignoredVersion: record.ignoredVersion,
      customized: record.customized,
      ...record.overrides,
      autonomy: record.autonomy,
      budgetTokens: record.budgetTokens,
      updatedAt: now,
    };
    await this.db
      .insert(orgRoles)
      .values({ id: defaultIdGenerator(), orgId: this.orgId, templateId: record.templateId, createdAt: now, ...values })
      .onConflictDoUpdate({ target: [orgRoles.orgId, orgRoles.templateId], set: values });
    return { ...record, orgId: this.orgId };
  }

  /** This organisation's role routing settings, or undefined when it never saved any (#BIT-236). */
  async getRoleRouting(): Promise<RoleRoutingSettings | undefined> {
    const row = await this.db.select().from(orgRoleRouting).where(eq(orgRoleRouting.orgId, this.orgId)).get();
    if (!row) return undefined;
    return { rules: row.rules, confidenceThreshold: row.confidenceThreshold };
  }

  async saveRoleRouting(settings: RoleRoutingSettings, actor: string, now: number): Promise<void> {
    const values = {
      rules: settings.rules,
      confidenceThreshold: settings.confidenceThreshold,
      updatedBy: actor,
      updatedAt: now,
    };
    await this.db
      .insert(orgRoleRouting)
      .values({ orgId: this.orgId, ...values })
      .onConflictDoUpdate({ target: orgRoleRouting.orgId, set: values });
  }

  /** This organisation's transition settings, or undefined when it never saved any (#BIT-238). */
  async getRoleTransitions(): Promise<RoleTransitionSettings | undefined> {
    const row = await this.db.select().from(orgRoleTransitions).where(eq(orgRoleTransitions.orgId, this.orgId)).get();
    if (!row) return undefined;
    return { automatic: row.automatic, maxHops: row.maxHops };
  }

  async saveRoleTransitions(settings: RoleTransitionSettings, actor: string, now: number): Promise<void> {
    const values = { automatic: settings.automatic, maxHops: settings.maxHops, updatedBy: actor, updatedAt: now };
    await this.db
      .insert(orgRoleTransitions)
      .values({ orgId: this.orgId, ...values })
      .onConflictDoUpdate({ target: orgRoleTransitions.orgId, set: values });
  }
}
