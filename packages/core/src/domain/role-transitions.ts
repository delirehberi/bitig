/**
 * Automatic role transitions (#BIT-238). The graph is each role's effective `handoffTargets`; this
 * module decides, from one handoff and the task's earlier hops, whether the next role may start on
 * its own or a person has to step in. Environment-neutral.
 */
import { z } from "zod";
import type { RoleAutonomy } from "./org-roles";
import { ROLE_TEMPLATE_SEEDS } from "./role-template-seeds";
import type { TaskHandoff } from "./task-handoff";

export const ROLE_TRANSITION_DEFAULT_MAX_HOPS = 10;
export const ROLE_TRANSITION_MAX_HOPS_LIMIT = 100;
/** Actor and comment author of every decision the router takes on its own. */
export const ROLE_ROUTER_ACTOR = "role-router";
/** Starts every `needsHuman` text a stopped transition sets, so confirming the handoff can clear it. */
export const ROLE_TRANSITION_ESCALATION_PREFIX = "Handoff stopped:";
/** A→B→A twice in a row: the length of A, B, A, B, A. */
const PING_PONG_PATH_LENGTH = 5;

export const RoleTransitionSettingsSchema = z.strictObject({
  automatic: z.boolean(),
  maxHops: z.number().int().min(1).max(ROLE_TRANSITION_MAX_HOPS_LIMIT),
});
export type RoleTransitionSettings = z.output<typeof RoleTransitionSettingsSchema>;

export const DEFAULT_ROLE_TRANSITION_SETTINGS: RoleTransitionSettings = {
  automatic: false,
  maxHops: ROLE_TRANSITION_DEFAULT_MAX_HOPS,
};

export interface TransitionTarget {
  readonly roleId: string;
  readonly slug: string;
  readonly autonomy: RoleAutonomy;
}

export type RoleTransitionDecision =
  | { readonly kind: "none" }
  | { readonly kind: "proceed"; readonly target: TransitionTarget; readonly reason: string }
  | { readonly kind: "escalate"; readonly target: TransitionTarget | undefined; readonly reason: string };

export interface RoleTransitionInput {
  readonly suggestedSlug: string | null;
  /** The source role's allowed targets that exist, in the organisation's configured order. */
  readonly targets: readonly TransitionTarget[];
  /** The task's handoffs, oldest first; only confirmed ones count as hops. */
  readonly history: readonly TaskHandoff[];
  readonly sourceRoleId: string;
  readonly maxHops: number;
}

/** The roles visited since a person last confirmed a hop (their decision restarts loop detection). */
function recentRolePath(hops: readonly TaskHandoff[]): string[] {
  const lastHumanHop = hops.findLastIndex((hop) => hop.confirmedBy !== ROLE_ROUTER_ACTOR);
  const path: string[] = [];
  for (const hop of hops.slice(Math.max(lastHumanHop, 0))) {
    if (path.at(-1) !== hop.sourceRoleId) path.push(hop.sourceRoleId);
    if (hop.nextRoleId) path.push(hop.nextRoleId);
  }
  return path;
}

function isPingPong(path: readonly string[]): boolean {
  const tail = path.slice(-PING_PONG_PATH_LENGTH);
  if (tail.length < PING_PONG_PATH_LENGTH || tail[0] === tail[1]) return false;
  return tail.every((roleId, index) => roleId === tail[index % 2]);
}

function guardReason(input: RoleTransitionInput, target: TransitionTarget): string | undefined {
  const hops = input.history.filter((handoff) => handoff.confirmedAt !== null);
  if (hops.length >= input.maxHops) {
    return `the task reached its limit of ${String(input.maxHops)} role hops.`;
  }
  const path = recentRolePath(hops);
  if (path.at(-1) !== input.sourceRoleId) path.push(input.sourceRoleId);
  if (isPingPong([...path, target.roleId])) {
    return `the task keeps bouncing between two roles (next would be \`${target.slug}\` again).`;
  }
  if (target.autonomy === "manual") {
    return `\`${target.slug}\` has manual autonomy, so a person starts it.`;
  }
  return undefined;
}

export function decideRoleTransition(input: RoleTransitionInput): RoleTransitionDecision {
  const { suggestedSlug, targets } = input;
  if (suggestedSlug === null) return { kind: "none" };
  const suggested = targets.find((candidate) => candidate.slug === suggestedSlug);
  const target = suggested ?? targets[0];
  if (!target) {
    return { kind: "escalate", target, reason: "the current role has no allowed handoff target." };
  }
  const choice = suggested
    ? `Next role \`${target.slug}\`: the suggested role is an allowed target.`
    : `Next role \`${target.slug}\`: suggested \`${suggestedSlug}\` is not an allowed target, so the first allowed one was chosen.`;
  const stopped = guardReason(input, target);
  return stopped
    ? { kind: "escalate", target, reason: `${stopped} ${choice}` }
    : { kind: "proceed", target, reason: choice };
}

/** The role a handoff leads to: the router's choice when it made one, else the agent's suggestion. */
export function handoffNextRoleSlug(handoff: TaskHandoff): string | null {
  const routed = ROLE_TEMPLATE_SEEDS.find((seed) => seed.id === handoff.nextRoleId);
  return routed?.slug ?? handoff.packet.suggested_next_role;
}
