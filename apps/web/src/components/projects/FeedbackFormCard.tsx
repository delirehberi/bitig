import { Copy, ExternalLink, Pencil, RefreshCw, Trash2 } from "lucide-react";
import type { FeedbackFormSummary } from "@bitig/api-client";
import { buildFeedbackIframeSnippet, buildFeedbackScriptSnippet } from "../../domain/feedback-snippets";
import { formatTimeAgo } from "../../domain/time-ago";

const ICON_SIZE = 12;
const NEVER_SUBMITTED = "never";
const ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 hover:bg-paper-2 disabled:opacity-50";
const DANGER_ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-danger/40 bg-paper px-2 py-1 text-2xs font-semibold text-danger hover:bg-paper-2 disabled:opacity-50";

export type CopyKind = "link" | "iframe" | "script";

export interface ConfirmAction {
  readonly kind: "rotate" | "delete";
  readonly form: FeedbackFormSummary;
}

interface FeedbackCopyActionsProps {
  readonly form: FeedbackFormSummary;
  readonly onCopy: (text: string, kind: CopyKind) => void;
}

function FeedbackCopyActions({ form, onCopy }: FeedbackCopyActionsProps) {
  return (
    <>
      <button
        type="button"
        className={ACTION_CLASS}
        onClick={() => {
          onCopy(form.publicUrl, "link");
        }}
      >
        <Copy size={ICON_SIZE} aria-hidden="true" />
        Copy link
      </button>
      <button
        type="button"
        className={ACTION_CLASS}
        onClick={() => {
          onCopy(buildFeedbackIframeSnippet(form), "iframe");
        }}
      >
        <Copy size={ICON_SIZE} aria-hidden="true" />
        Copy iframe
      </button>
      <button
        type="button"
        className={ACTION_CLASS}
        onClick={() => {
          onCopy(buildFeedbackScriptSnippet(form), "script");
        }}
      >
        <Copy size={ICON_SIZE} aria-hidden="true" />
        Copy script
      </button>
      <a href={form.publicUrl} target="_blank" rel="noopener noreferrer" className={ACTION_CLASS}>
        <ExternalLink size={ICON_SIZE} aria-hidden="true" />
        Preview
      </a>
    </>
  );
}

interface FeedbackManageActionsProps {
  readonly form: FeedbackFormSummary;
  readonly isBusy: boolean;
  readonly onEdit: (form: FeedbackFormSummary) => void;
  readonly onToggleEnabled: (form: FeedbackFormSummary) => void;
  readonly onRequestConfirm: (action: ConfirmAction) => void;
}

function FeedbackManageActions(props: FeedbackManageActionsProps) {
  const { form, isBusy, onEdit, onToggleEnabled, onRequestConfirm } = props;
  return (
    <>
      <button
        type="button"
        className={ACTION_CLASS}
        disabled={isBusy}
        onClick={() => {
          onEdit(form);
        }}
      >
        <Pencil size={ICON_SIZE} aria-hidden="true" />
        Edit
      </button>
      <button
        type="button"
        className={ACTION_CLASS}
        disabled={isBusy}
        onClick={() => {
          onToggleEnabled(form);
        }}
      >
        {form.enabled ? "Pause" : "Enable"}
      </button>
      <button
        type="button"
        className={ACTION_CLASS}
        disabled={isBusy}
        onClick={() => {
          onRequestConfirm({ kind: "rotate", form });
        }}
      >
        <RefreshCw size={ICON_SIZE} aria-hidden="true" />
        Rotate link
      </button>
      <button
        type="button"
        className={DANGER_ACTION_CLASS}
        disabled={isBusy}
        onClick={() => {
          onRequestConfirm({ kind: "delete", form });
        }}
      >
        <Trash2 size={ICON_SIZE} aria-hidden="true" />
        Delete
      </button>
    </>
  );
}

interface FeedbackConfirmBarProps {
  readonly pending: ConfirmAction;
  readonly isBusy: boolean;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

function FeedbackConfirmBar({ pending, isBusy, onConfirm, onCancel }: FeedbackConfirmBarProps) {
  const isRotate = pending.kind === "rotate";
  return (
    <div
      role="alertdialog"
      aria-label={isRotate ? "Confirm link rotation" : "Confirm delete"}
      className="flex flex-wrap items-center gap-2 rounded-md border border-rule bg-paper p-2 text-2xs text-ink-2"
    >
      <span>
        {isRotate
          ? "Rotating the link breaks the current link and every embed of this form. Continue?"
          : `Delete "${pending.form.name}" and all of its submissions? This cannot be undone.`}
      </span>
      <button
        type="button"
        className={isRotate ? ACTION_CLASS : DANGER_ACTION_CLASS}
        disabled={isBusy}
        onClick={onConfirm}
      >
        {isRotate ? "Rotate" : "Delete"}
      </button>
      <button type="button" className={ACTION_CLASS} disabled={isBusy} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

interface FeedbackFormCardProps {
  readonly form: FeedbackFormSummary;
  readonly canEdit: boolean;
  readonly isBusy: boolean;
  readonly pending: ConfirmAction | null;
  readonly onCopy: (text: string, kind: CopyKind) => void;
  readonly onEdit: (form: FeedbackFormSummary) => void;
  readonly onToggleEnabled: (form: FeedbackFormSummary) => void;
  readonly onRequestConfirm: (action: ConfirmAction) => void;
  readonly onConfirmPending: (action: ConfirmAction) => void;
  readonly onCancelConfirm: () => void;
}

export function FeedbackFormCard(props: FeedbackFormCardProps) {
  const { form, canEdit, isBusy, pending } = props;
  const lastSubmitted = form.lastSubmittedAt ? formatTimeAgo(form.lastSubmittedAt) : NEVER_SUBMITTED;

  return (
    <article className="flex flex-col gap-2 rounded-md border border-rule bg-paper-2 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-ink">{form.name}</span>
        <span
          className={`rounded-pill px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider ${
            form.enabled ? "bg-ok-soft text-ok" : "bg-paper-3 text-ink-3"
          }`}
        >
          {form.enabled ? "Accepting" : "Paused"}
        </span>
      </div>
      <p className="m-0 text-2xs text-ink-3">
        {form.pendingCount} pending · {form.submissionCount} submissions · last submission {lastSubmitted}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <FeedbackCopyActions form={form} onCopy={props.onCopy} />
        {canEdit && (
          <FeedbackManageActions
            form={form}
            isBusy={isBusy}
            onEdit={props.onEdit}
            onToggleEnabled={props.onToggleEnabled}
            onRequestConfirm={props.onRequestConfirm}
          />
        )}
      </div>
      {pending && (
        <FeedbackConfirmBar
          pending={pending}
          isBusy={isBusy}
          onConfirm={() => {
            props.onConfirmPending(pending);
          }}
          onCancel={props.onCancelConfirm}
        />
      )}
    </article>
  );
}
