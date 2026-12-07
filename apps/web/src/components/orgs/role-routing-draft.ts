import { ROLE_TEMPLATE_SEEDS, RoleRoutingSettingsSchema, type RoleRoutingSettings } from "@bitig/core";

export interface RuleDraft {
  readonly label: string;
  readonly projectId: string;
  readonly roleSlug: string;
}

export interface Draft {
  readonly threshold: string;
  readonly rules: readonly RuleDraft[];
}

export const THRESHOLD_MIN = 0;
export const THRESHOLD_MAX = 1;
const FALLBACK_ROLE_SLUG = ROLE_TEMPLATE_SEEDS[0]?.slug ?? "";

export const NEW_RULE: RuleDraft = { label: "", projectId: "", roleSlug: FALLBACK_ROLE_SLUG };

export function draftFrom(settings: RoleRoutingSettings): Draft {
  return {
    threshold: String(settings.confidenceThreshold),
    rules: settings.rules.map((rule) => ({
      label: rule.label ?? "",
      projectId: rule.projectId ?? "",
      roleSlug: rule.roleSlug,
    })),
  };
}

function thresholdFrom(text: string): number | undefined {
  const value = Number(text);
  const isValid = text.trim() !== "" && Number.isFinite(value) && value >= THRESHOLD_MIN && value <= THRESHOLD_MAX;
  return isValid ? value : undefined;
}

function ruleFrom(rule: RuleDraft): RoleRoutingSettings["rules"][number] | undefined {
  const label = rule.label.trim();
  const projectId = rule.projectId.trim();
  if (label === "" && projectId === "") return undefined;
  return {
    roleSlug: rule.roleSlug,
    ...(label !== "" ? { label } : {}),
    ...(projectId !== "" ? { projectId } : {}),
  };
}

/** Returns the settings to save, or the first problem the user must fix before saving. */
export function settingsFrom(draft: Draft): { readonly settings: RoleRoutingSettings } | { readonly problem: string } {
  const confidenceThreshold = thresholdFrom(draft.threshold);
  if (confidenceThreshold === undefined) {
    return {
      problem: `The confidence threshold must be a number between ${String(THRESHOLD_MIN)} and ${String(THRESHOLD_MAX)}.`,
    };
  }
  const rules: RoleRoutingSettings["rules"][number][] = [];
  for (const [position, drafted] of draft.rules.entries()) {
    const rule = ruleFrom(drafted);
    if (!rule) return { problem: `Rule ${String(position + 1)} needs a label, a project, or both.` };
    rules.push(rule);
  }
  const parsed = RoleRoutingSettingsSchema.safeParse({ rules, confidenceThreshold });
  if (!parsed.success) {
    return { problem: parsed.error.issues[0]?.message ?? "Role routing settings are invalid." };
  }
  return { settings: parsed.data };
}
