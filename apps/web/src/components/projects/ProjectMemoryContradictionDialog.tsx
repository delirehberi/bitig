import { useId, useRef, useState, type SyntheticEvent } from "react";
import { AlertTriangle, ShieldCheck, X } from "lucide-react";
import {
  PROJECT_MEMORY_BODY_MAX,
  PROJECT_MEMORY_TITLE_MAX,
  type ProjectMemoryContradictionAction,
  type ProjectMemoryEntry,
  type ResolveProjectMemoryContradictionInput,
} from "@bitig/core";
import { formatTimeAgo } from "../../domain/time-ago";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { parseAnchorsText, parseTagsText, shortCommitSha } from "./memory-draft";

const ICON_SIZE = 16;
const FIELD_CLASS =
  "w-full rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink focus-visible:outline-focus disabled:opacity-50";
const LABEL_CLASS = "flex flex-col gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3";

const ACTION_OPTIONS: readonly {
  readonly value: ProjectMemoryContradictionAction;
  readonly label: string;
  readonly hint: string;
}[] = [
  {
    value: "keep_existing",
    label: "Keep current entry",
    hint: "Dismiss the contradiction and keep the existing content.",
  },
  {
    value: "apply_proposed",
    label: "Apply proposed update",
    hint: "Update this entry in place using the proposed content below.",
  },
  {
    value: "supersede_with_proposed",
    label: "Supersede with new entry",
    hint: "Retire the current entry as superseded and publish a new entry.",
  },
];

export interface ProjectMemoryContradictionDialogProps {
  readonly entry: ProjectMemoryEntry;
  readonly sourceTaskLabel?: string | null | undefined;
  readonly sourceRoleLabel?: string | null | undefined;
  readonly onClose: () => void;
  readonly onResolve: (input: ResolveProjectMemoryContradictionInput) => Promise<void>;
}

export function ProjectMemoryContradictionDialog({
  entry,
  sourceTaskLabel,
  sourceRoleLabel,
  onClose,
  onResolve,
}: ProjectMemoryContradictionDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
  const headingId = useId();
  const idPrefix = useId();
  const fieldId = (name: string): string => `${idPrefix}-${name}`;

  const contradiction = entry.contradiction;
  const [action, setAction] = useState<ProjectMemoryContradictionAction>("apply_proposed");
  const [title, setTitle] = useState(() => contradiction?.proposedTitle ?? entry.title);
  const [body, setBody] = useState(() => contradiction?.proposedBody ?? entry.body);
  const [tagsText, setTagsText] = useState(() =>
    (contradiction?.proposedTags ?? entry.tags).join(", "),
  );
  const [anchorsText, setAnchorsText] = useState(() =>
    (contradiction?.proposedAnchors ?? entry.anchors).join("\n"),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!contradiction) return null;

  function selectAction(next: ProjectMemoryContradictionAction): void {
    setAction(next);
    if (!contradiction) return;
    if (next === "keep_existing") {
      setTitle(entry.title);
      setBody(entry.body);
      setTagsText(entry.tags.join(", "));
      setAnchorsText(entry.anchors.join("\n"));
    } else {
      setTitle(contradiction.proposedTitle);
      setBody(contradiction.proposedBody);
      setTagsText(contradiction.proposedTags.join(", "));
      setAnchorsText(contradiction.proposedAnchors.join("\n"));
    }
  }

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (title.trim().length === 0 || body.trim().length === 0) {
      setError("Title and details cannot be empty.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onResolve({
        action,
        title: title.trim(),
        body: body.trim(),
        tags: parseTagsText(tagsText),
        anchors: parseAnchorsText(anchorsText),
      });
    } catch (err) {
      setError(err instanceof Error && err.message.length > 0 ? err.message : "Could not resolve contradiction.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={headingId}
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close contradiction resolution dialog"
          className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
        >
          <X size={ICON_SIZE} />
        </button>

        <h2 id={headingId} className="m-0 mb-2 flex items-center gap-2 pr-6 font-display text-lg font-bold text-ink">
          <AlertTriangle size={18} className="shrink-0 text-danger" aria-hidden="true" />
          Resolve flagged contradiction
        </h2>

        <div className="mb-4 rounded-md border border-danger/30 bg-danger-soft p-3 text-xs text-ink">
          <p className="m-0 font-semibold text-danger">Curator note</p>
          <p className="m-0 mt-1 whitespace-pre-wrap">{contradiction.reason}</p>
          <p className="m-0 mt-1.5 text-2xs text-ink-3">
            Flagged {formatTimeAgo(contradiction.flaggedAt)}
            {sourceTaskLabel ? ` · Task ${sourceTaskLabel}` : ""}
            {sourceRoleLabel ? ` · Role ${sourceRoleLabel}` : ""}
            {contradiction.sourceCommit ? ` · Commit ${shortCommitSha(contradiction.sourceCommit)}` : ""}
          </p>
        </div>

        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <section className="rounded-md border border-rule bg-paper-2 p-3">
            <h3 className="m-0 mb-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-3">
              Current entry
            </h3>
            <p className="m-0 text-xs font-semibold text-ink">{entry.title}</p>
            <p className="m-0 mt-1 whitespace-pre-wrap text-xs text-ink-2">{entry.body}</p>
          </section>
          <section className="rounded-md border border-accent/40 bg-accent-soft p-3">
            <h3 className="m-0 mb-1.5 text-2xs font-semibold uppercase tracking-wider text-accent-ink">
              Proposed update
            </h3>
            <p className="m-0 text-xs font-semibold text-ink">{contradiction.proposedTitle}</p>
            <p className="m-0 mt-1 whitespace-pre-wrap text-xs text-ink-2">{contradiction.proposedBody}</p>
          </section>
        </div>

        <form className="flex flex-col gap-3" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
            <legend className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
              Resolution action
            </legend>
            {ACTION_OPTIONS.map((option) => (
              <label
                key={option.value}
                className={`flex cursor-pointer items-start gap-2 rounded-md border p-2.5 text-xs ${
                  action === option.value
                    ? "border-accent bg-accent-soft text-ink"
                    : "border-rule bg-paper-2 text-ink-2 hover:text-ink"
                }`}
              >
                <input
                  type="radio"
                  name="contradiction-action"
                  value={option.value}
                  checked={action === option.value}
                  disabled={saving}
                  onChange={() => {
                    selectAction(option.value);
                  }}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-semibold text-ink">{option.label}</span>
                  <span className="block text-2xs text-ink-3">{option.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <label htmlFor={fieldId("title")} className={LABEL_CLASS}>
            Final title
            <input
              id={fieldId("title")}
              className={FIELD_CLASS}
              value={title}
              maxLength={PROJECT_MEMORY_TITLE_MAX}
              disabled={saving}
              onChange={(e) => {
                setTitle(e.target.value);
              }}
            />
          </label>

          <label htmlFor={fieldId("body")} className={LABEL_CLASS}>
            Final details
            <textarea
              id={fieldId("body")}
              className={`${FIELD_CLASS} min-h-20 resize-y`}
              rows={3}
              value={body}
              maxLength={PROJECT_MEMORY_BODY_MAX}
              disabled={saving}
              onChange={(e) => {
                setBody(e.target.value);
              }}
            />
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label htmlFor={fieldId("tags")} className={LABEL_CLASS}>
              Final tags
              <input
                id={fieldId("tags")}
                className={FIELD_CLASS}
                value={tagsText}
                disabled={saving}
                onChange={(e) => {
                  setTagsText(e.target.value);
                }}
              />
            </label>
            <label htmlFor={fieldId("anchors")} className={LABEL_CLASS}>
              Final anchors (one per line)
              <textarea
                id={fieldId("anchors")}
                className={`${FIELD_CLASS} font-mono text-2xs`}
                rows={2}
                value={anchorsText}
                disabled={saving}
                onChange={(e) => {
                  setAnchorsText(e.target.value);
                }}
              />
            </label>
          </div>

          <p className="m-0 flex items-center gap-1.5 text-2xs text-ink-3">
            <ShieldCheck size={13} className="shrink-0 text-accent-ink" aria-hidden="true" />
            Resolving marks the resulting entry verified and authoritative so the curator never overwrites it.
          </p>

          {error && (
            <p role="alert" className="m-0 text-xs text-danger">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-medium text-ink-2 hover:bg-paper-2 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-accent px-4 py-1.5 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
            >
              {saving ? "Resolving..." : "Confirm resolution"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
