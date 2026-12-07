import { useId, useRef, useState, type SyntheticEvent } from "react";
import { ShieldCheck, X } from "lucide-react";
import {
  PROJECT_MEMORY_ALL_ROLES,
  PROJECT_MEMORY_BODY_MAX,
  PROJECT_MEMORY_KINDS,
  PROJECT_MEMORY_REFERENCE_MAX,
  PROJECT_MEMORY_TITLE_MAX,
  type ProjectMemoryEntry,
  type ProjectMemoryKind,
} from "@bitig/core";
import { useRoleOptions } from "../../domain/task-roles";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import {
  MEMORY_KIND_LABELS,
  emptyMemoryEntryDraft,
  memoryEntryDraftFrom,
  type MemoryEntryDraft,
} from "./memory-draft";

const ICON_SIZE = 16;
const FIELD_CLASS =
  "w-full rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink focus-visible:outline-focus disabled:opacity-50";
const LABEL_CLASS = "flex flex-col gap-1 text-2xs font-semibold uppercase tracking-wider text-ink-3";
const SAVE_ERROR_FALLBACK = "Could not save the memory entry.";

export interface ProjectMemoryEntryDialogProps {
  /** The entry being edited, or `null` when creating a new entry. */
  readonly editing: ProjectMemoryEntry | null;
  readonly onClose: () => void;
  readonly onSave: (draft: MemoryEntryDraft) => Promise<void>;
}

export function ProjectMemoryEntryDialog({ editing, onClose, onSave }: ProjectMemoryEntryDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);
  const headingId = useId();
  const idPrefix = useId();
  const fieldId = (name: string): string => `${idPrefix}-${name}`;
  const roleOptions = useRoleOptions();

  const [draft, setDraft] = useState<MemoryEntryDraft>(() =>
    editing ? memoryEntryDraftFrom(editing) : emptyMemoryEntryDraft(),
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function update<K extends keyof MemoryEntryDraft>(key: K, value: MemoryEntryDraft[K]): void {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (draft.title.trim().length === 0) {
      setError("Enter a title for the memory entry.");
      return;
    }
    if (draft.body.trim().length === 0) {
      setError("Enter details for the memory entry.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      await onSave(draft);
    } catch (err) {
      setError(err instanceof Error && err.message.length > 0 ? err.message : SAVE_ERROR_FALLBACK);
    } finally {
      setSaving(false);
    }
  }

  const hasCustomRoleScope =
    draft.roleScope !== PROJECT_MEMORY_ALL_ROLES &&
    !roleOptions.some((role) => role.templateId === draft.roleScope);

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
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none"
        onClick={(e) => {
          e.stopPropagation();
        }}
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close memory entry dialog"
          className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
        >
          <X size={ICON_SIZE} />
        </button>

        <h2 id={headingId} className="m-0 mb-3 pr-6 font-display text-lg font-bold text-ink">
          {editing ? "Edit memory entry" : "New memory entry"}
        </h2>

        <p className="m-0 mb-4 flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-2.5 py-2 text-2xs text-ink-2">
          <ShieldCheck size={14} className="shrink-0 text-accent-ink" aria-hidden="true" />
          Human edits are marked authoritative. The memory curator will never overwrite them.
        </p>

        <form className="flex flex-col gap-3.5" onSubmit={(e) => void handleSubmit(e)} noValidate>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label htmlFor={fieldId("kind")} className={LABEL_CLASS}>
              Kind
              <select
                id={fieldId("kind")}
                className={FIELD_CLASS}
                value={draft.kind}
                disabled={saving}
                onChange={(e) => {
                  update("kind", e.target.value as ProjectMemoryKind);
                }}
              >
                {PROJECT_MEMORY_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {MEMORY_KIND_LABELS[kind]}
                  </option>
                ))}
              </select>
            </label>

            <label htmlFor={fieldId("roleScope")} className={LABEL_CLASS}>
              Role scope
              <select
                id={fieldId("roleScope")}
                className={FIELD_CLASS}
                value={draft.roleScope}
                disabled={saving}
                onChange={(e) => {
                  update("roleScope", e.target.value);
                }}
              >
                <option value={PROJECT_MEMORY_ALL_ROLES}>All roles</option>
                {roleOptions.map((role) => (
                  <option key={role.templateId} value={role.templateId}>
                    {role.name}
                  </option>
                ))}
                {hasCustomRoleScope && <option value={draft.roleScope}>{draft.roleScope}</option>}
              </select>
            </label>
          </div>

          <label htmlFor={fieldId("title")} className={LABEL_CLASS}>
            Title
            <input
              id={fieldId("title")}
              className={FIELD_CLASS}
              value={draft.title}
              maxLength={PROJECT_MEMORY_TITLE_MAX}
              placeholder="e.g. Never rename applied D1 migrations"
              disabled={saving}
              onChange={(e) => {
                update("title", e.target.value);
              }}
            />
          </label>

          <label htmlFor={fieldId("body")} className={LABEL_CLASS}>
            Details
            <textarea
              id={fieldId("body")}
              className={`${FIELD_CLASS} min-h-24 resize-y`}
              rows={4}
              value={draft.body}
              maxLength={PROJECT_MEMORY_BODY_MAX}
              placeholder="Explain the pattern, command, decision, or gotcha for agents and teammates."
              disabled={saving}
              onChange={(e) => {
                update("body", e.target.value);
              }}
            />
          </label>

          <label htmlFor={fieldId("tags")} className={LABEL_CLASS}>
            Tags (comma-separated)
            <input
              id={fieldId("tags")}
              className={FIELD_CLASS}
              value={draft.tagsText}
              placeholder="d1, migrations, worker"
              disabled={saving}
              onChange={(e) => {
                update("tagsText", e.target.value);
              }}
            />
          </label>

          <label htmlFor={fieldId("anchors")} className={LABEL_CLASS}>
            File anchors (one relative path per line)
            <textarea
              id={fieldId("anchors")}
              className={`${FIELD_CLASS} font-mono text-2xs`}
              rows={3}
              value={draft.anchorsText}
              placeholder={"packages/storage-d1/src/project-memory-schema.ts\napps/worker/src/index.ts"}
              disabled={saving}
              onChange={(e) => {
                update("anchorsText", e.target.value);
              }}
            />
          </label>

          <label htmlFor={fieldId("sourceCommit")} className={LABEL_CLASS}>
            Source commit (optional)
            <input
              id={fieldId("sourceCommit")}
              className={`${FIELD_CLASS} font-mono text-2xs`}
              value={draft.sourceCommit}
              maxLength={PROJECT_MEMORY_REFERENCE_MAX}
              placeholder="e.g. 9c359c4"
              disabled={saving}
              onChange={(e) => {
                update("sourceCommit", e.target.value);
              }}
            />
          </label>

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
              {saving ? "Saving..." : editing ? "Save authoritative edit" : "Create entry"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
