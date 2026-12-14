/** Tells the notification center which browser popups were shown, so a toast does not repeat them. */
import type { NotificationKind } from "@bitig/core";
import type { NotificationTrigger } from "./notifications";

export const POPUP_SHOWN_EVENT = "bitig:popup-shown";

const KIND_TRIGGERS: Readonly<Record<NotificationKind, NotificationTrigger | null>> = {
  run_finished: "agentRun",
  run_failed: "agentRun",
  run_waiting_approval: "agentRun",
  needs_human: "needsHuman",
  awaiting_approval: "awaitingApproval",
  task_completed: "taskCompleted",
  work_stalled: "workStalled",
  // Browser popups have no comment trigger.
  comment: null,
};

function popupKey(taskRef: string, trigger: NotificationTrigger): string {
  return `${taskRef}:${trigger}`;
}

export function popupKeyForKind(taskRef: string, kind: NotificationKind): string | undefined {
  const trigger = KIND_TRIGGERS[kind];
  return trigger === null ? undefined : popupKey(taskRef, trigger);
}

export function announcePopupShown(taskRef: string, trigger: NotificationTrigger): void {
  window.dispatchEvent(new CustomEvent<string>(POPUP_SHOWN_EVENT, { detail: popupKey(taskRef, trigger) }));
}
