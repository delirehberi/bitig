import {
  ROLE_BUDGET_TOKENS_MAX,
  type OrgRoleView,
  type RoleAutonomy,
  type RoleTemplateContent,
  type UpdateOrgRoleInput,
} from "@bitig/core";

/** The editable form of one role. Lists are edited as comma-separated text. */
export interface RoleDraft {
  readonly name: string;
  readonly description: string;
  readonly systemPrompt: string;
  readonly capabilities: string;
  readonly toolAllowlist: string;
  readonly defaultRunProfile: string;
  readonly handoffTargets: string;
  readonly autonomy: RoleAutonomy;
  /** Empty means no budget. */
  readonly budgetTokens: string;
}

export function formatList(values: readonly string[]): string {
  return values.join(", ");
}

export function parseList(text: string): string[] {
  return text
    .split(",")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function draftFromRole(role: OrgRoleView): RoleDraft {
  return {
    name: role.content.name,
    description: role.content.description,
    systemPrompt: role.content.systemPrompt,
    capabilities: formatList(role.content.capabilities),
    toolAllowlist: formatList(role.content.toolAllowlist),
    defaultRunProfile: role.content.defaultRunProfile,
    handoffTargets: formatList(role.content.handoffTargets),
    autonomy: role.autonomy,
    budgetTokens: role.budgetTokens === null ? "" : String(role.budgetTokens),
  };
}

/** The budget as a whole number, `null` when empty, or `undefined` when the text is not a valid budget. */
export function parseBudget(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === "") return null;
  const value = Number(trimmed);
  return Number.isInteger(value) && value > 0 && value <= ROLE_BUDGET_TOKENS_MAX ? value : undefined;
}

/** A message for the first invalid field, or null when the draft can be saved. */
export function draftError(draft: RoleDraft): string | null {
  if (parseBudget(draft.budgetTokens) === undefined) {
    return `Budget must be a whole number between 1 and ${ROLE_BUDGET_TOKENS_MAX.toLocaleString("en-US")}, or empty for no budget.`;
  }
  return null;
}

function sameList(left: readonly string[], right: readonly string[]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * The edit to send: only the fields that differ from the role as shown, so unchanged fields keep
 * following the template. Returns null when nothing changed. Callers validate with `draftError` first.
 */
export function patchFromDraft(draft: RoleDraft, role: OrgRoleView): UpdateOrgRoleInput | null {
  const next: RoleTemplateContent = {
    name: draft.name.trim(),
    description: draft.description.trim(),
    systemPrompt: draft.systemPrompt.trim(),
    capabilities: parseList(draft.capabilities),
    toolAllowlist: parseList(draft.toolAllowlist),
    defaultRunProfile: draft.defaultRunProfile.trim(),
    handoffTargets: parseList(draft.handoffTargets),
  };
  const patch: { -readonly [Key in keyof UpdateOrgRoleInput]: UpdateOrgRoleInput[Key] } = {};
  if (next.name !== role.content.name) patch.name = next.name;
  if (next.description !== role.content.description) patch.description = next.description;
  if (next.systemPrompt !== role.content.systemPrompt) patch.systemPrompt = next.systemPrompt;
  if (!sameList(next.capabilities, role.content.capabilities)) patch.capabilities = next.capabilities;
  if (!sameList(next.toolAllowlist, role.content.toolAllowlist)) patch.toolAllowlist = next.toolAllowlist;
  if (next.defaultRunProfile !== role.content.defaultRunProfile) patch.defaultRunProfile = next.defaultRunProfile;
  if (!sameList(next.handoffTargets, role.content.handoffTargets)) patch.handoffTargets = next.handoffTargets;
  if (draft.autonomy !== role.autonomy) patch.autonomy = draft.autonomy;
  const budget = parseBudget(draft.budgetTokens);
  if (budget !== undefined && budget !== role.budgetTokens) patch.budgetTokens = budget;
  return Object.keys(patch).length > 0 ? patch : null;
}
