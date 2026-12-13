import type { ApprovalDecision, RunControlInput, RunMilestone, AgentRun } from "@bitig/core";
import { RunControlConflict } from "./run-control-conflict";
import { ACTIVE_STATES } from "./run-control-states";
import type { T3ServiceDeps } from "./service";

export type ApprovalControl = Extract<RunControlInput, { action: "approve" | "reject" }>;

export function isApprovalControl(input: RunControlInput): input is ApprovalControl {
  return input.action === "approve" || input.action === "reject";
}

export function checkApprovalState(run: AgentRun, input: ApprovalControl): void {
  if (run.awaitingApproval?.id !== input.approvalId) {
    throw new RunControlConflict("This approval has already been answered or is no longer pending.");
  }
  // A finished turn is the usual case: the agent asked, then ended its turn to wait.
  if (ACTIVE_STATES.has(run.state) || run.state === "finished") return;
  throw new RunControlConflict(`Cannot ${input.action} while the run is ${run.state}.`);
}

export function approvalDecision(input: ApprovalControl, actor: string): ApprovalDecision {
  return {
    outcome: input.action === "approve" ? "approved" : "rejected",
    actor,
    ...(input.note ? { note: input.note } : {}),
  };
}

export async function findAnsweredApproval(
  deps: T3ServiceDeps,
  taskId: string,
  input: ApprovalControl,
  actor: string,
): Promise<RunMilestone | undefined> {
  const answered = await deps.store.milestones.getApproval(taskId, input.runId, input.approvalId);
  const decision = answered?.detail.kind === "blocked" ? answered.detail.approval?.decision : undefined;
  if (!decision) return undefined;
  if (decision.outcome !== approvalDecision(input, actor).outcome) {
    throw new RunControlConflict("This approval has already been answered differently.");
  }
  return answered;
}
