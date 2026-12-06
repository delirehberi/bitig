import {
  type T3AllowedMcpTool,
  type T3GitMetadata,
  type T3PendingQuestion,
  T3PendingQuestionSchema,
  type T3RunSummary,
  type T3RunUsageReadout,
  type T3ThreadSummary,
} from "@bitig/core";

export interface T3PendingQuestionsReadout {
  pendingRequestIds: string[];
  pendingQuestions: T3PendingQuestion[];
  pendingRequestId?: string | undefined;
}

export interface T3LiveThreadReadout extends T3PendingQuestionsReadout {
  gitMetadata?: T3GitMetadata | undefined;
  thread?: T3ThreadSummary | undefined;
  recentRuns?: T3RunSummary[] | undefined;
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  stopReason?: string | undefined;
  /** Timing and provider-reported usage of the latest run, only once that run has completed (#BIT-163). */
  runUsage?: T3RunUsageReadout | undefined;
  /** The stopped turn failed before doing any work in a session carried over from an earlier turn (#BIT-336). */
  failedOnResume?: boolean | undefined;
}

export async function readPendingQuestionsFromListPayload(
  callTool: (name: T3AllowedMcpTool, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
  pendingListPayload: Record<string, unknown>,
): Promise<T3PendingQuestionsReadout> {
  const rawRequestIds: unknown[] = Array.isArray(pendingListPayload.requestIds)
    ? pendingListPayload.requestIds
    : [];
  const pendingRequestIds = rawRequestIds.filter(
    (id: unknown): id is string => typeof id === "string" && id.trim().length > 0,
  );

  let pendingRequestId: string | undefined = pendingRequestIds[0];
  const pendingQuestions: T3PendingQuestion[] = [];

  if (pendingRequestId) {
    const readPending = await callTool("t3_pending_request", {
      action: "read",
      requestId: pendingRequestId,
    }).catch((): Record<string, unknown> => ({}));
    if (typeof readPending.requestId === "string" && readPending.requestId.trim().length > 0) {
      pendingRequestId = readPending.requestId.trim();
    }
    const rawQuestions: unknown[] = Array.isArray(readPending.questions) ? readPending.questions : [];
    for (const q of rawQuestions) {
      const parsed = T3PendingQuestionSchema.safeParse(q);
      if (parsed.success) {
        pendingQuestions.push(parsed.data);
      }
    }
  }

  return {
    pendingRequestIds,
    pendingQuestions,
    ...(pendingRequestId ? { pendingRequestId } : {}),
  };
}
