import {
  NotFoundError,
  ROLE_TEMPLATE_SEEDS,
  applyRoleEdit,
  defaultOrgRoleRecord,
  diffRoleContent,
  ignoreRoleUpdate,
  mergeRoleUpdate,
  resetOrgRole,
  resolveEffectiveRole,
  type OrgRoleRecord,
  type OrgRoleView,
  type RoleAutonomy,
  type RoleTemplate,
  type UpdateOrgRoleInput,
} from "@bitig/core";
import type { D1OrgRoleStore } from "@bitig/storage-d1";

export type OrgRoleAction = "merge" | "ignore" | "reset";

/** The role content a run starts with, and the template/override versions it came from (#BIT-231). */
export interface RunRole {
  readonly templateId: string;
  readonly name: string;
  readonly systemPrompt: string;
  readonly defaultRunProfile: string;
  readonly templateVersion: number;
  readonly forkedFromVersion: number;
  readonly toolAllowlist: readonly string[];
  readonly handoffTargets: readonly string[];
  readonly slug: string;
  readonly autonomy: RoleAutonomy;
}

interface RoleEntry {
  readonly template: RoleTemplate;
  readonly record: OrgRoleRecord;
}

/** Seeds missing or outdated templates, then pairs every template with this organisation's record (or its default). */
async function loadRoleEntries(store: D1OrgRoleStore, orgId: string, now: number): Promise<RoleEntry[]> {
  await store.syncTemplates(ROLE_TEMPLATE_SEEDS, now);
  const templates = await store.listTemplates();
  const records = new Map((await store.listRecords()).map((record) => [record.templateId, record]));
  return templates.map((template) => ({
    template,
    record: records.get(template.id) ?? defaultOrgRoleRecord(orgId, template),
  }));
}

function requireEntry(entries: readonly RoleEntry[], slug: string): RoleEntry {
  const entry = entries.find((candidate) => candidate.template.slug === slug);
  if (!entry) throw new NotFoundError("org_role", slug);
  return entry;
}

/** The effective role plus, when an update is pending, the field diff from the fork to the latest template. */
async function viewOf(store: D1OrgRoleStore, { template, record }: RoleEntry): Promise<OrgRoleView> {
  const effective = resolveEffectiveRole(template, record);
  if (!effective.updateAvailable) return { ...effective, updateChanges: [] };
  const forked = await store.getTemplateVersion(template.id, record.forkedFromVersion);
  if (!forked) {
    throw new Error(`role template ${template.slug} has no snapshot for version ${String(record.forkedFromVersion)}`);
  }
  return { ...effective, updateChanges: diffRoleContent(forked, template.content, record.overrides) };
}

/** Every global template as this organisation sees it. */
export async function listOrgRoles(store: D1OrgRoleStore, orgId: string, now: number): Promise<OrgRoleView[]> {
  const entries = await loadRoleEntries(store, orgId, now);
  return Promise.all(entries.map((entry) => viewOf(store, entry)));
}

/** The role a task is assigned to, as this organisation sees it; undefined when the template is unknown. */
export async function loadRunRole(
  store: D1OrgRoleStore,
  orgId: string,
  templateId: string,
  now: number,
): Promise<RunRole | undefined> {
  const entry = (await loadRoleEntries(store, orgId, now)).find(({ template }) => template.id === templateId);
  if (!entry) return undefined;
  const effective = resolveEffectiveRole(entry.template, entry.record);
  return {
    templateId,
    name: effective.content.name,
    systemPrompt: effective.content.systemPrompt,
    defaultRunProfile: effective.content.defaultRunProfile,
    templateVersion: effective.templateVersion,
    forkedFromVersion: effective.forkedFromVersion,
    toolAllowlist: effective.content.toolAllowlist,
    handoffTargets: effective.content.handoffTargets,
    slug: effective.slug,
    autonomy: effective.autonomy,
  };
}

/** The organisation whose roles are being changed, and when. */
interface OrgRoleScope {
  readonly store: D1OrgRoleStore;
  readonly orgId: string;
  readonly now: number;
}

export async function updateOrgRole(
  { store, orgId, now }: OrgRoleScope,
  slug: string,
  patch: UpdateOrgRoleInput,
): Promise<OrgRoleView> {
  const entry = requireEntry(await loadRoleEntries(store, orgId, now), slug);
  const saved = await store.saveRecord(applyRoleEdit(entry.record, entry.template, patch), now);
  return viewOf(store, { template: entry.template, record: saved });
}

export async function runOrgRoleAction(
  { store, orgId, now }: OrgRoleScope,
  slug: string,
  action: OrgRoleAction,
): Promise<OrgRoleView> {
  const entry = requireEntry(await loadRoleEntries(store, orgId, now), slug);
  const { template, record } = entry;
  const next = (() => {
    switch (action) {
      case "merge":
        return mergeRoleUpdate(record, template);
      case "ignore":
        return ignoreRoleUpdate(record, template);
      case "reset":
        return resetOrgRole(record, template);
    }
  })();
  const saved = await store.saveRecord(next, now);
  return viewOf(store, { template, record: saved });
}
