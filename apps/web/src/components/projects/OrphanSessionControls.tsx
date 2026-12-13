import type { OrphanSettleState } from "./useOrphanSessionSettle";
import type { ResolvedProjectActiveSession } from "./activeSessions";

export type OrphanActions = Pick<OrphanSettleState, "busyThreadId" | "errorsByThreadId" | "settle">;

interface OrphanSessionControlsProps {
  readonly session: ResolvedProjectActiveSession;
  readonly orphan: OrphanActions;
}

/**
 * Badge and Settle action for an untracked orphan sibling; renders nothing for any other session.
 * An orphan never counts as the task's own session (#BIT-439).
 */
export function OrphanSessionControls({ session, orphan }: OrphanSessionControlsProps) {
  const { orphanOfTaskId, hostId } = session;
  if (orphanOfTaskId === undefined || hostId === undefined) return null;
  const ofCode = session.orphanOfTaskCode ?? orphanOfTaskId;
  const error = orphan.errorsByThreadId[session.threadId];
  return (
    <>
      <span
        className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper-3 px-2 py-0.5 text-2xs font-semibold text-ink-2"
        title={`Untracked helper sharing the worktree of ${ofCode}`}
      >
        orphan · not tracked · of {ofCode}
      </span>
      <button
        type="button"
        disabled={orphan.busyThreadId === session.threadId}
        onClick={(e) => {
          e.stopPropagation();
          void orphan.settle(session);
        }}
        className="inline-flex items-center gap-0.5 rounded-pill border border-rule bg-paper px-2 py-0.5 text-2xs font-semibold text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        Settle
      </button>
      {error && (
        <span role="alert" className="text-2xs text-danger">
          {error}
        </span>
      )}
    </>
  );
}
