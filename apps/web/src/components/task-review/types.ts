/*
 * Props of the task review card and list (#BIT-275). They are plain data and callbacks, with no
 * router, storage or context, so the MCP Apps views (#BIT-246, #BIT-247) can render the same
 * components inside their `ui://` bundle.
 */

/** Where a drafted task stands in review. */
export type ReviewTaskState = "pending" | "approved" | "rejected";

export interface ReviewTask {
  readonly id: string;
  readonly code?: string | undefined;
  readonly title: string;
  readonly description: string;
  readonly projectLabel: string;
  readonly priority?: string | undefined;
  readonly runLevel?: string | undefined;
  readonly labels: readonly string[];
  readonly state: ReviewTaskState;
  /** What the status pill says, e.g. "Awaiting approval" or "In progress". */
  readonly statusLabel: string;
}

export interface ReviewTaskEdit {
  readonly title: string;
  readonly description: string;
}

export interface ReviewActions {
  /** Resolves to false when the edit was not saved, so the form stays open with the person's text. */
  readonly onSave: (id: string, edit: ReviewTaskEdit) => Promise<boolean>;
  readonly onApprove: (ids: readonly string[]) => void;
  /** Omit where there is no work queue; the button is then hidden. */
  readonly onApproveAndQueue?: ((ids: readonly string[]) => void) | undefined;
  readonly onReject: (id: string) => void;
}

/** Progress of the requests made through `ReviewActions`. */
export interface ReviewProgress {
  readonly busyIds: ReadonlySet<string>;
  readonly errors: ReadonlyMap<string, string>;
}
