import { useState } from "react";
import { settleOrphanT3Session } from "../../services/t3";
import type { ResolvedProjectActiveSession } from "./activeSessions";

const SETTLE_FAILED_MESSAGE = "Could not settle T3 session";

export interface OrphanSettleState {
  readonly busyThreadId: string | null;
  /** Threads settled in this view; their rows are hidden until the next load confirms them gone. */
  readonly settledThreadIds: ReadonlySet<string>;
  readonly errorsByThreadId: Readonly<Record<string, string>>;
  readonly settle: (session: ResolvedProjectActiveSession) => Promise<void>;
}

/** Settle state for untracked orphan sibling sessions, keyed by thread (#BIT-439). */
export function useOrphanSessionSettle(): OrphanSettleState {
  const [busyThreadId, setBusyThreadId] = useState<string | null>(null);
  const [settledThreadIds, setSettledThreadIds] = useState<ReadonlySet<string>>(() => new Set());
  const [errorsByThreadId, setErrorsByThreadId] = useState<Readonly<Record<string, string>>>({});

  async function settle(session: ResolvedProjectActiveSession): Promise<void> {
    const threadId = session.threadId;
    const hostId = session.hostId;
    if (!hostId) return;
    setBusyThreadId(threadId);
    setErrorsByThreadId((prev) => ({ ...prev, [threadId]: "" }));
    try {
      await settleOrphanT3Session(threadId, hostId);
      setSettledThreadIds((prev) => new Set(prev).add(threadId));
    } catch (error) {
      const message = error instanceof Error ? error.message : SETTLE_FAILED_MESSAGE;
      setErrorsByThreadId((prev) => ({ ...prev, [threadId]: message }));
    } finally {
      setBusyThreadId(null);
    }
  }

  return { busyThreadId, settledThreadIds, errorsByThreadId, settle };
}
