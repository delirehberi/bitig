/**
 * Routing of new tasks to a role (#BIT-236).
 *
 * An organisation's rules (label or project → role) are evaluated first. When no rule matches, a
 * model picks a role from role cards (name, description, capabilities; never full prompts). A model
 * answer below the organisation's confidence threshold, or no answer at all, lands with the project
 * manager role. Environment-neutral: no Node, DOM or Workers APIs.
 */
import { z } from "zod";
import { ROLE_SLUG_PATTERN } from "./org-roles";

// ---------------------------------------------------------------------------
// Constants & limits
// ---------------------------------------------------------------------------

export const ROLE_ROUTING_PROJECT_MANAGER_SLUG = "project-manager";
export const ROLE_ROUTING_DEFAULT_THRESHOLD = 0.6;
export const ROLE_ROUTING_RULES_MAX_COUNT = 100;
export const ROLE_ROUTING_LABEL_MAX = 64;
export const ROLE_ROUTING_PROJECT_ID_MAX = 200;
export const ROLE_ROUTING_REASON_MAX = 500;

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const RoleRoutingRuleSchema = z
  .strictObject({
    label: z.string().trim().min(1).max(ROLE_ROUTING_LABEL_MAX).optional(),
    projectId: z.string().trim().min(1).max(ROLE_ROUTING_PROJECT_ID_MAX).optional(),
    roleSlug: z.string().regex(ROLE_SLUG_PATTERN),
  })
  .refine((rule) => rule.label !== undefined || rule.projectId !== undefined, {
    message: "a routing rule needs a label, a project, or both",
  });

export type RoleRoutingRule = z.output<typeof RoleRoutingRuleSchema>;

export const RoleRoutingSettingsSchema = z.strictObject({
  rules: z.array(RoleRoutingRuleSchema).max(ROLE_ROUTING_RULES_MAX_COUNT),
  confidenceThreshold: z.number().min(0).max(1),
});

export type RoleRoutingSettings = z.output<typeof RoleRoutingSettingsSchema>;

export const DEFAULT_ROLE_ROUTING_SETTINGS: RoleRoutingSettings = {
  rules: [],
  confidenceThreshold: ROLE_ROUTING_DEFAULT_THRESHOLD,
};

// ---------------------------------------------------------------------------
// Decisions
// ---------------------------------------------------------------------------

/** What the router knows about a new task. */
export interface RoleRoutingTask {
  readonly projectId: string;
  readonly labels: readonly string[];
}

/** A role as the model sees it: never its system prompt. */
export interface RoleCard {
  readonly slug: string;
  readonly name: string;
  readonly description: string;
  readonly capabilities: readonly string[];
}

/** The model's answer, before it is checked against the role cards. */
export const ModelRoleAnswerSchema = z.object({
  role: z.string().regex(ROLE_SLUG_PATTERN),
  confidence: z.number().min(0).max(1),
  reason: z.string().trim().min(1).max(ROLE_ROUTING_REASON_MAX),
});

export type ModelRoleAnswer = z.output<typeof ModelRoleAnswerSchema>;

/** Outcome of asking the model: an answer, or why there is none (logged on the task). */
export type ModelRoleOutcome =
  | { readonly ok: true; readonly answer: ModelRoleAnswer }
  | { readonly ok: false; readonly reason: string };

export type RoleRoutingDecision =
  | { readonly source: "rule"; readonly roleSlug: string; readonly reason: string }
  | { readonly source: "model"; readonly roleSlug: string; readonly confidence: number; readonly reason: string }
  | { readonly source: "fallback"; readonly roleSlug: string; readonly reason: string };

/** Matching is case-insensitive for labels; a rule's conditions must all hold. */
function ruleMatches(rule: RoleRoutingRule, task: RoleRoutingTask): boolean {
  if (rule.projectId !== undefined && rule.projectId !== task.projectId) return false;
  if (rule.label === undefined) return true;
  const wanted = rule.label.toLowerCase();
  return task.labels.some((label) => label.trim().toLowerCase() === wanted);
}

function describeRule(rule: RoleRoutingRule, position: number): string {
  const conditions: string[] = [];
  if (rule.label !== undefined) conditions.push(`label "${rule.label}"`);
  if (rule.projectId !== undefined) conditions.push(`project ${rule.projectId}`);
  return `rule ${String(position + 1)} (${conditions.join(" and ")})`;
}

/**
 * Returns the first rule whose role exists among the role cards. A rule naming an unknown role is
 * skipped, so a stale rule never routes a task to nothing.
 */
export function matchRoleRoutingRule(
  task: RoleRoutingTask,
  rules: readonly RoleRoutingRule[],
  roles: readonly RoleCard[],
): { readonly rule: RoleRoutingRule; readonly position: number } | undefined {
  const known = new Set(roles.map((role) => role.slug));
  for (const [position, rule] of rules.entries()) {
    if (known.has(rule.roleSlug) && ruleMatches(rule, task)) return { rule, position };
  }
  return undefined;
}

/**
 * Decides the role for a new task. Rules come first; the model is only asked when no rule matches.
 * The model's role must be one of the role cards and its confidence must reach the threshold;
 * otherwise the project manager takes the task.
 */
export async function decideTaskRole(input: {
  readonly task: RoleRoutingTask;
  readonly settings: RoleRoutingSettings;
  readonly roles: readonly RoleCard[];
  readonly askModel: (roles: readonly RoleCard[]) => Promise<ModelRoleOutcome>;
}): Promise<RoleRoutingDecision> {
  const { task, settings, roles } = input;
  const matched = matchRoleRoutingRule(task, settings.rules, roles);
  if (matched) {
    return {
      source: "rule",
      roleSlug: matched.rule.roleSlug,
      reason: `Matched ${describeRule(matched.rule, matched.position)}.`,
    };
  }

  const outcome = await input.askModel(roles);
  if (!outcome.ok) {
    return fallbackDecision(`No rule matched and the model did not answer (${outcome.reason}).`);
  }

  const { answer } = outcome;
  if (!roles.some((role) => role.slug === answer.role)) {
    return fallbackDecision(`No rule matched and the model chose unknown role "${answer.role}".`);
  }
  if (answer.confidence < settings.confidenceThreshold) {
    return fallbackDecision(
      `No rule matched; model suggested "${answer.role}" with confidence ${answer.confidence.toFixed(2)}, below the threshold ${settings.confidenceThreshold.toFixed(2)}. Model reason: ${answer.reason}`,
    );
  }
  return {
    source: "model",
    roleSlug: answer.role,
    confidence: answer.confidence,
    reason: answer.reason,
  };
}

/** The project manager takes tasks no rule or confident model answer places. */
function fallbackDecision(reason: string): RoleRoutingDecision {
  return {
    source: "fallback",
    roleSlug: ROLE_ROUTING_PROJECT_MANAGER_SLUG,
    reason: `${reason} Assigned to the project manager.`,
  };
}
