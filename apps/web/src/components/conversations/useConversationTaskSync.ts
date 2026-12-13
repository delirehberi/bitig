import { useEffect } from "react";
import type { ProjectT3Thread } from "@bitig/core";
import { useRunProfiles } from "../../domain/run-profiles";
import { CONVERSATION_POLL_INTERVAL_MS } from "./useConversationMessages";
import type { ConversationTaskSource } from "./useTaskReview";

/**
 * Picks up tasks the agent drafts while a conversation is open: on every new message or state
 * change, when a proposal becomes drafts, and on the message poll interval while it works. Realtime sync may be switched off.
 */
export function useConversationTaskSync(
  thread: ProjectT3Thread | undefined,
  messageCount: number,
  resyncTasks: ConversationTaskSource["resyncTasks"],
): void {
  const { reload: reloadRunProfiles } = useRunProfiles();
  const threadId = thread?.id;
  const state = thread?.state;
  const draftsCreatedAt = thread?.taskProposal?.createdAt;

  useEffect(() => {
    if (threadId === undefined) return;
    function sync() {
      void resyncTasks();
      reloadRunProfiles();
    }
    sync();
    if (state !== "working") return;
    const timer = setInterval(sync, CONVERSATION_POLL_INTERVAL_MS);
    return () => {
      clearInterval(timer);
    };
  }, [threadId, state, draftsCreatedAt, messageCount, resyncTasks, reloadRunProfiles]);
}
