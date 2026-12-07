import type { MouseEvent } from "react";
import type { AgentRun } from "@bitig/core";
import { useRunControl } from "../../hooks/useRunControl";

interface Props {
  readonly taskId: string;
  readonly run: AgentRun;
}

/**
 * Approve / Reject for the approval a run waits on (#BIT-288); the answer goes into the run's
 * thread. Renders nothing when the run waits on no approval.
 */
export function RunApprovalActions({ taskId, run }: Props) {
  const { control, pending, error } = useRunControl(taskId, run);
  const approval = run.awaitingApproval;
  if (!approval) return null;
  const answer = (event: MouseEvent, action: "approve" | "reject") => {
    // On a card, answering must not also open the task.
    event.stopPropagation();
    void control({ action, approvalId: approval.id }).catch((failure: unknown) => {
      console.warn(`Run approval ${action} failed`, failure);
    });
  };
  return (
    <div
      role="group"
      aria-label={`Approve or reject: ${approval.action}`}
      className="flex flex-wrap items-center gap-1.5"
    >
      <button
        type="button"
        disabled={pending}
        onClick={(event) => {
          answer(event, "approve");
        }}
        className="rounded-md border border-ok/40 bg-paper px-2 py-1 text-2xs font-semibold text-ok transition-colors hover:bg-paper-2 focus-visible:outline-focus disabled:opacity-50"
      >
        Approve
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={(event) => {
          answer(event, "reject");
        }}
        className="rounded-md border border-danger/40 bg-paper px-2 py-1 text-2xs font-semibold text-danger transition-colors hover:bg-paper-2 focus-visible:outline-focus disabled:opacity-50"
      >
        Reject
      </button>
      {error && (
        <span role="alert" className="text-2xs text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
