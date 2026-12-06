/**
 * Role templates and organisation roles with copy-on-write overrides (#BIT-229).
 *
 * A role template is global and versioned. An organisation's role stores only the template fields
 * it changed (`overrides`); a null override reads the template. The effective role is the template
 * overlaid with those overrides. Environment-neutral: no Node, DOM or Workers APIs.
 */
import { z } from "zod";
import { RUN_LEVEL_KEY_PATTERN } from "./run-profile";

// ---------------------------------------------------------------------------
// Constants & limits
// ---------------------------------------------------------------------------

export const ROLE_NAME_MAX = 120;
export const ROLE_DESCRIPTION_MAX = 1000;
export const ROLE_SYSTEM_PROMPT_MAX = 20000;
export const ROLE_CAPABILITY_MAX = 64;
export const ROLE_CAPABILITIES_MAX_COUNT = 50;
export const ROLE_TOOL_NAME_MAX = 128;
export const ROLE_TOOLS_MAX_COUNT = 100;
export const ROLE_SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
export const ROLE_HANDOFF_TARGETS_MAX_COUNT = 20;
export const ROLE_BUDGET_TOKENS_MAX = 1_000_000_000;

export const ROLE_AUTONOMY_LEVELS = ["manual", "supervised", "autonomous"] as const;
export const RoleAutonomySchema = z.enum(ROLE_AUTONOMY_LEVELS);
export type RoleAutonomy = z.output<typeof RoleAutonomySchema>;
/** Autonomy an organisation role reads when it has no override (no template field carries it). */
export const DEFAULT_ROLE_AUTONOMY: RoleAutonomy = "supervised";

// ---------------------------------------------------------------------------
// Template content
// ---------------------------------------------------------------------------

const RoleNameSchema = z.string().trim().min(1).max(ROLE_NAME_MAX);
const RoleDescriptionSchema = z.string().trim().max(ROLE_DESCRIPTION_MAX);
const RoleSystemPromptSchema = z.string().trim().min(1).max(ROLE_SYSTEM_PROMPT_MAX);
const RoleCapabilitiesSchema = z
  .array(z.string().trim().min(1).max(ROLE_CAPABILITY_MAX))
  .max(ROLE_CAPABILITIES_MAX_COUNT);
const RoleToolAllowlistSchema = z
  .array(z.string().trim().min(1).max(ROLE_TOOL_NAME_MAX))
  .max(ROLE_TOOLS_MAX_COUNT);
const RoleDefaultRunProfileSchema = z.string().regex(RUN_LEVEL_KEY_PATTERN);
const RoleHandoffTargetsSchema = z
  .array(z.string().regex(ROLE_SLUG_PATTERN))
  .max(ROLE_HANDOFF_TARGETS_MAX_COUNT);

export const RoleTemplateContentSchema = z.strictObject({
  name: RoleNameSchema,
  description: RoleDescriptionSchema,
  systemPrompt: RoleSystemPromptSchema,
  capabilities: RoleCapabilitiesSchema,
  toolAllowlist: RoleToolAllowlistSchema,
  defaultRunProfile: RoleDefaultRunProfileSchema,
  handoffTargets: RoleHandoffTargetsSchema,
});
export type RoleTemplateContent = z.output<typeof RoleTemplateContentSchema>;

/** Template fields an organisation may override. Autonomy and budget are org-only settings. */
export const ROLE_TEMPLATE_FIELDS = [
  "name",
  "description",
  "systemPrompt",
  "capabilities",
  "toolAllowlist",
  "defaultRunProfile",
  "handoffTargets",
] as const satisfies readonly (keyof RoleTemplateContent)[];
export type RoleTemplateField = (typeof ROLE_TEMPLATE_FIELDS)[number];

/** A template as stored: its current version and content. Older versions live in snapshots. */
export interface RoleTemplate {
  readonly id: string;
  readonly slug: string;
  readonly version: number;
  readonly content: RoleTemplateContent;
  readonly updatedAt: string;
}

/** Template fields an organisation has overridden; null reads the template. */
export type RoleOverrides = { readonly [Field in RoleTemplateField]: RoleTemplateContent[Field] | null };


type MutableRoleOverrides = { -readonly [Field in RoleTemplateField]: RoleTemplateContent[Field] | null };

export const EMPTY_ROLE_OVERRIDES: RoleOverrides = {
  name: null,
  description: null,
  systemPrompt: null,
  capabilities: null,
  toolAllowlist: null,
  defaultRunProfile: null,
  handoffTargets: null,
};

/** An organisation's role for one template. Null fields read the template or the default. */
export interface OrgRoleRecord {
  readonly orgId: string;
  readonly templateId: string;
  /** Template version the overrides were made against; the "update available" baseline. */
  readonly forkedFromVersion: number;
  /** Template version whose update the organisation dismissed; null when none was dismissed. */
  readonly ignoredVersion: number | null;
  readonly customized: boolean;
  readonly overrides: RoleOverrides;
  readonly autonomy: RoleAutonomy | null;
  readonly budgetTokens: number | null;
}

/** An organisation role's settings with overrides applied, plus its update status. */
export interface EffectiveRole {
  readonly templateId: string;
  readonly slug: string;
  readonly templateVersion: number;
  readonly forkedFromVersion: number;
  readonly customized: boolean;
  readonly updateAvailable: boolean;
  readonly overriddenFields: readonly RoleTemplateField[];
  readonly content: RoleTemplateContent;
  readonly autonomy: RoleAutonomy;
  readonly budgetTokens: number | null;
}

/** An organisation role for the API: its effective settings and, when an update is pending, the upstream diff. */
export interface OrgRoleView extends EffectiveRole {
  readonly updateChanges: readonly RoleFieldChange[];
}

/** The record an organisation has before its first edit: it reads the template at its current version. */
export function defaultOrgRoleRecord(orgId: string, template: RoleTemplate): OrgRoleRecord {
  return {
    orgId,
    templateId: template.id,
    forkedFromVersion: template.version,
    ignoredVersion: null,
    customized: false,
    overrides: EMPTY_ROLE_OVERRIDES,
    autonomy: null,
    budgetTokens: null,
  };
}

/** Template fields overlaid with overrides: an override wins, a null override reads the template. */
export function resolveRoleContent(template: RoleTemplateContent, overrides: RoleOverrides): RoleTemplateContent {
  return {
    name: overrides.name ?? template.name,
    description: overrides.description ?? template.description,
    systemPrompt: overrides.systemPrompt ?? template.systemPrompt,
    capabilities: overrides.capabilities ?? template.capabilities,
    toolAllowlist: overrides.toolAllowlist ?? template.toolAllowlist,
    defaultRunProfile: overrides.defaultRunProfile ?? template.defaultRunProfile,
    handoffTargets: overrides.handoffTargets ?? template.handoffTargets,
  };
}

/** Whether the template has a version newer than the organisation's fork and was not dismissed. */
export function isRoleUpdateAvailable(
  templateVersion: number,
  record: Pick<OrgRoleRecord, "forkedFromVersion" | "ignoredVersion">,
): boolean {
  if (templateVersion <= record.forkedFromVersion) return false;
  return record.ignoredVersion === null || templateVersion > record.ignoredVersion;
}

export function resolveEffectiveRole(template: RoleTemplate, record: OrgRoleRecord): EffectiveRole {
  const overriddenFields = ROLE_TEMPLATE_FIELDS.filter((field) => record.overrides[field] !== null);
  return {
    templateId: template.id,
    slug: template.slug,
    templateVersion: template.version,
    forkedFromVersion: record.forkedFromVersion,
    customized: record.customized,
    updateAvailable: isRoleUpdateAvailable(template.version, record),
    overriddenFields,
    content: resolveRoleContent(template.content, record.overrides),
    autonomy: record.autonomy ?? DEFAULT_ROLE_AUTONOMY,
    budgetTokens: record.budgetTokens,
  };
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

/**
 * A partial edit. A field value is stored as an override unless it equals the template, in which
 * case the override is dropped so the field keeps following the template. Null clears the override.
 */
export const UpdateOrgRoleInputSchema = z
  .strictObject({
    name: RoleTemplateContentSchema.shape.name.nullable().optional(),
    description: RoleTemplateContentSchema.shape.description.nullable().optional(),
    systemPrompt: RoleTemplateContentSchema.shape.systemPrompt.nullable().optional(),
    capabilities: RoleTemplateContentSchema.shape.capabilities.nullable().optional(),
    toolAllowlist: RoleTemplateContentSchema.shape.toolAllowlist.nullable().optional(),
    defaultRunProfile: RoleTemplateContentSchema.shape.defaultRunProfile.nullable().optional(),
    handoffTargets: RoleTemplateContentSchema.shape.handoffTargets.nullable().optional(),
    autonomy: RoleAutonomySchema.nullable().optional(),
    budgetTokens: z.number().int().positive().max(ROLE_BUDGET_TOKENS_MAX).nullable().optional(),
  })
  .refine((input) => Object.keys(input).length > 0, "Provide at least one role field to change");
export type UpdateOrgRoleInput = z.output<typeof UpdateOrgRoleInputSchema>;

function valuesEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** Generic so each field keeps its own value type; a union-keyed write would intersect them. */
function setOverride<Field extends RoleTemplateField>(
  overrides: MutableRoleOverrides,
  field: Field,
  value: RoleTemplateContent[Field] | null,
): void {
  overrides[field] = value;
}

export function applyRoleEdit(
  record: OrgRoleRecord,
  template: RoleTemplate,
  patch: UpdateOrgRoleInput,
): OrgRoleRecord {
  const overrides: MutableRoleOverrides = { ...record.overrides };
  for (const field of ROLE_TEMPLATE_FIELDS) {
    const value = patch[field];
    if (value === undefined) continue;
    setOverride(overrides, field, value === null || valuesEqual(value, template.content[field]) ? null : value);
  }
  return {
    ...record,
    overrides,
    autonomy: patch.autonomy === undefined ? record.autonomy : patch.autonomy,
    budgetTokens: patch.budgetTokens === undefined ? record.budgetTokens : patch.budgetTokens,
    // The first customisation records the template version it was made against. Later edits keep
    // that baseline, so an upstream update stays visible until it is merged, ignored or reset.
    forkedFromVersion: record.customized ? record.forkedFromVersion : template.version,
    customized: true,
  };
}

/** Accepts the upstream version: the fork moves to the template's version and overrides equal to upstream are dropped. */
export function mergeRoleUpdate(record: OrgRoleRecord, template: RoleTemplate): OrgRoleRecord {
  const overrides: MutableRoleOverrides = { ...record.overrides };
  for (const field of ROLE_TEMPLATE_FIELDS) {
    const value = overrides[field];
    if (value !== null && valuesEqual(value, template.content[field])) setOverride(overrides, field, null);
  }
  return { ...record, overrides, forkedFromVersion: template.version, ignoredVersion: null };
}

/** Dismisses the update for this template version; a newer version shows again. */
export function ignoreRoleUpdate(record: OrgRoleRecord, template: RoleTemplate): OrgRoleRecord {
  return { ...record, ignoredVersion: template.version };
}

/** Clears every override and org-only setting, so the role reads the latest template. */
export function resetOrgRole(record: OrgRoleRecord, template: RoleTemplate): OrgRoleRecord {
  return {
    ...record,
    forkedFromVersion: template.version,
    ignoredVersion: null,
    customized: false,
    overrides: EMPTY_ROLE_OVERRIDES,
    autonomy: null,
    budgetTokens: null,
  };
}

// ---------------------------------------------------------------------------
// Upstream diff
// ---------------------------------------------------------------------------

export interface RoleFieldChange {
  readonly field: RoleTemplateField;
  readonly from: RoleTemplateContent[RoleTemplateField];
  readonly to: RoleTemplateContent[RoleTemplateField];
  /** True when the organisation overrides this field, so the upstream change does not reach the role. */
  readonly overridden: boolean;
}

/** Field-level changes between the fork's template content and the latest template content. */
export function diffRoleContent(
  forked: RoleTemplateContent,
  latest: RoleTemplateContent,
  overrides: RoleOverrides,
): RoleFieldChange[] {
  const changes: RoleFieldChange[] = [];
  for (const field of ROLE_TEMPLATE_FIELDS) {
    if (valuesEqual(forked[field], latest[field])) continue;
    changes.push({ field, from: forked[field], to: latest[field], overridden: overrides[field] !== null });
  }
  return changes;
}

