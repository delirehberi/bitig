/**
 * Approval gates (#BIT-288): risky actions a person wants to approve before an agent run does them.
 * A project sets the defaults and a task may override each gate; the gates on for a run go into
 * its prompt, and the agent asks with `request_approval` before such an action.
 */
import { z } from "zod";
import { NEEDS_HUMAN_MAX } from "./constants";
import type { RoleAutonomy } from "./org-roles";

export const APPROVAL_GATES = ["delete_files", "change_plan", "add_dependencies", "run_commands", "deploy"] as const;
export const ApprovalGateSchema = z.enum(APPROVAL_GATES);
export type ApprovalGate = z.output<typeof ApprovalGateSchema>;

export const APPROVAL_GATE_LABELS: Readonly<Record<ApprovalGate, string>> = {
  delete_files: "Ask before deleting files",
  change_plan: "Ask before changing a person-written plan",
  add_dependencies: "Ask before adding dependencies or migrations",
  run_commands: "Ask before running commands outside the project's known checks",
  deploy: "Ask before deploying or changing production",
};

/** What each gate covers, as written into the run prompt. */
const APPROVAL_GATE_RULES: Readonly<Record<ApprovalGate, string>> = {
  delete_files: "Deleting, moving away or emptying any file, tests included.",
  change_plan:
    "Changing, reordering or removing checklist steps a person wrote. Writing a plan into an empty checklist and ticking steps are fine.",
  add_dependencies: "Adding or upgrading a package dependency, or adding or editing a database migration.",
  run_commands:
    "Running a command other than the project's known checks (its Makefile targets or package scripts) and read-only inspection (e.g. git status, git diff, ls, rg).",
  deploy:
    "Deploying, publishing or releasing, running a migration against a remote database, or changing production configuration or infrastructure.",
};

/**
 * Gate settings: `true` asks, `false` does not. For a project a missing gate is off; for a task a
 * missing gate follows the project.
 */
export const ApprovalGateSettingsSchema = z.partialRecord(ApprovalGateSchema, z.boolean());
export type ApprovalGateSettings = z.output<typeof ApprovalGateSettingsSchema>;

export const PutApprovalGatesInputSchema = z.strictObject({ gates: ApprovalGateSettingsSchema });

/** A task's gates as the settings UI shows them. */
export const TaskApprovalGatesSchema = z.strictObject({
  project: ApprovalGateSettingsSchema,
  task: ApprovalGateSettingsSchema,
  active: z.array(ApprovalGateSchema),
});
export type TaskApprovalGates = z.output<typeof TaskApprovalGatesSchema>;

/** The gates that ask for a task: its own setting when it has one, the project's otherwise. */
export function resolveApprovalGates(
  project: ApprovalGateSettings | undefined,
  task: ApprovalGateSettings | undefined,
): ApprovalGate[] {
  return APPROVAL_GATES.filter((gate) => task?.[gate] ?? project?.[gate] ?? false);
}

/** A role run that is not `autonomous` always asks before deploying, whatever the settings say (#BIT-238). */
export function applyRoleAutonomyGates(autonomy: RoleAutonomy, gates: readonly ApprovalGate[]): ApprovalGate[] {
  return APPROVAL_GATES.filter((gate) => gates.includes(gate) || (gate === "deploy" && autonomy !== "autonomous"));
}

export const APPROVAL_ACTION_MAX = 500;
export const APPROVAL_REASON_MAX = 1000;
export const APPROVAL_NOTE_MAX = 2000;

const ApprovalActionSchema = z.string().trim().min(1).max(APPROVAL_ACTION_MAX);
const ApprovalReasonSchema = z.string().trim().min(1).max(APPROVAL_REASON_MAX);
export const ApprovalNoteSchema = z.string().trim().min(1).max(APPROVAL_NOTE_MAX);

export const RequestApprovalInputSchema = z.strictObject({
  task: z.string().trim().min(1),
  gate: ApprovalGateSchema.exactOptional(),
  action: ApprovalActionSchema,
  reason: ApprovalReasonSchema,
});
export type RequestApprovalInput = z.output<typeof RequestApprovalInputSchema>;

/** An approval the run is waiting on. */
export const PendingApprovalSchema = z.strictObject({
  id: z.uuid(),
  gate: ApprovalGateSchema.exactOptional(),
  action: ApprovalActionSchema,
  reason: ApprovalReasonSchema,
});
export type PendingApproval = z.output<typeof PendingApprovalSchema>;

export const APPROVAL_OUTCOMES = ["approved", "rejected"] as const;
export type ApprovalOutcome = (typeof APPROVAL_OUTCOMES)[number];

export const ApprovalDecisionSchema = z.strictObject({
  outcome: z.enum(APPROVAL_OUTCOMES),
  actor: z.string().min(1),
  note: ApprovalNoteSchema.exactOptional(),
});
export type ApprovalDecision = z.output<typeof ApprovalDecisionSchema>;

/** The approval carried by a `blocked` milestone, with the person's answer once given. */
export const ApprovalMilestoneSchema = PendingApprovalSchema.extend({
  decision: ApprovalDecisionSchema.exactOptional(),
});

/** The text set on `task.needsHuman` while the approval waits. */
export function approvalNeedsHuman(approval: Pick<PendingApproval, "action" | "reason">): string {
  return `Approval needed: ${approval.action}\nWhy: ${approval.reason}`.slice(0, NEEDS_HUMAN_MAX);
}

/** The run prompt section listing the gates on for a task; `undefined` when none are. */
export function formatApprovalGatesSection(gates: readonly ApprovalGate[], code: string): string | undefined {
  if (gates.length === 0) return undefined;
  return [
    "## Approval Gates",
    "",
    `A person must approve these actions on ${code} before you take them:`,
    ...gates.map((gate) => `- \`${gate}\`: ${APPROVAL_GATE_RULES[gate]}`),
    "",
    `Before such an action, call \`request_approval({ task: "${code}", gate, action, reason })\`: \`action\` names exactly what you will do (e.g. the file paths or the command) and \`reason\` says why. Put related actions in one request. Then end your turn without taking the action or anything that depends on it, and do not poll. Bitig sends the person's answer into this thread: on approval take exactly the approved action and continue; on rejection do not take it and change course.`,
  ].join("\n");
}

/** The message sent into the run's thread with a person's answer. */
export function approvalDecisionPrompt(
  approval: Pick<PendingApproval, "action">,
  decision: ApprovalDecision,
  code: string,
): string {
  const note = decision.note ? `\nNote from ${decision.actor}: ${decision.note}` : "";
  if (decision.outcome === "approved") {
    return `Approved by ${decision.actor}: ${approval.action}\nTake exactly this action for ${code}, then continue the approved work.${note}`;
  }
  return `Rejected by ${decision.actor}: ${approval.action}\nDo not take this action. Change course on ${code}: find an approach that does not need it, or ask again with request_approval if you cannot continue without it.${note}`;
}
