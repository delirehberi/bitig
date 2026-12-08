import { ValidationError, type ProjectT3Thread, type RespondT3PendingRequestInput } from "@bitig/core";
import { connectT3Host } from "./connection";
import { currentTime, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { requireProjectThread } from "./project-thread-scope";

export async function respondToProjectT3Request(
  deps: T3ServiceDeps,
  target: { projectId: string | null; threadId: string; hostId: string | undefined },
  input: RespondT3PendingRequestInput,
): Promise<ProjectT3Thread> {
  const thread = await requireProjectThread(deps, target.projectId, target.threadId, target.hostId);
  const now = currentTime(deps);
  const client = await connectT3Host(deps, requireRecordedHostId(thread.hostId), now);
  const pending = await client.readThreadPendingQuestions(thread.threadId);
  if (pending.pendingRequestUnreadable) {
    throw new ValidationError("T3 could not confirm that this question is still pending. Try again.", []);
  }
  if (pending.pendingRequestId !== input.requestId || pending.pendingQuestions.length === 0) {
    throw new ValidationError("This question is no longer pending in this conversation", []);
  }
  await client.respondToPendingRequest({ threadId: thread.threadId, ...input });
  return (
    (await deps.store.updateProjectThreadState(target.projectId, thread.threadId, {
      hostId: thread.hostId,
      state: "working",
      now,
    })) ?? thread
  );
}
