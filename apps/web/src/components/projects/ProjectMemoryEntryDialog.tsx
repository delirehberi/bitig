import { useId, useState, type SyntheticEvent } from "react";
import { ShieldCheck } from "lucide-react";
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
import { MEMORY_KIND_LABELS, emptyMemoryEntryDraft, memoryEntryDraftFrom, type MemoryEntryDraft } from "./memory-draft";
import { FIELD_CLASS, LABEL_CLASS, MemoryDialog, MemoryDialogFooter, MemoryField } from "./MemoryDialog";

const SAVE_ERROR_FALLBACK = "Could not save the memory entry.";

interface ProjectMemoryEntryDialogProps {
  /** The entry being edited, or `null` when creating a new entry. */
  readonly editing: ProjectMemoryEntry | null;
  readonly onClose: () => void;
  readonly onSave: (draft: MemoryEntryDraft) => Promise<void>;
}

function draftProblem(draft: MemoryEntryDraft): string | null {
  if (draft.title.trim().length === 0) return "Enter a title for the memory entry.";
  if (draft.body.trim().length === 0) return "Enter details for the memory entry.";
  return null;
}

function useEntryForm({ editing, onSave }: ProjectMemoryEntryDialogProps) {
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
    const problem = draftProblem(draft);
    setError(problem);
    if (problem) return;
    setSaving(true);
    try {
      await onSave(draft);
    } catch (err) {
      setError(err instanceof Error && err.message.length > 0 ? err.message : SAVE_ERROR_FALLBACK);
    } finally {
      setSaving(false);
    }
  }

  return { draft, error, saving, update, handleSubmit };
}

type EntryForm = ReturnType<typeof useEntryForm>;

function ClassificationFields({ draft, saving, update }: EntryForm) {
  const roleOptions = useRoleOptions();
  const hasCustomRoleScope =
    draft.roleScope !== PROJECT_MEMORY_ALL_ROLES && !roleOptions.some((role) => role.templateId === draft.roleScope);
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className={LABEL_CLASS}>
        Kind
        <select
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

      <label className={LABEL_CLASS}>
        Role scope
        <select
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
  );
}

function ContentFields({ draft, saving, update }: EntryForm) {
  const field = (key: "title" | "body" | "tagsText" | "anchorsText" | "sourceCommit") => ({
    value: draft[key],
    disabled: saving,
    onChange: (value: string) => {
      update(key, value);
    },
  });
  return (
    <>
      <MemoryField
        {...field("title")}
        label="Title"
        maxLength={PROJECT_MEMORY_TITLE_MAX}
        placeholder="e.g. Never rename applied D1 migrations"
      />
      <MemoryField
        {...field("body")}
        label="Details"
        rows={4}
        className="min-h-24 resize-y"
        maxLength={PROJECT_MEMORY_BODY_MAX}
        placeholder="Explain the pattern, command, decision, or gotcha for agents and teammates."
      />
      <MemoryField {...field("tagsText")} label="Tags (comma-separated)" placeholder="d1, migrations, worker" />
      <MemoryField
        {...field("anchorsText")}
        label="File anchors (one relative path per line)"
        rows={3}
        className="font-mono text-2xs"
        placeholder={"packages/storage-d1/src/project-memory-schema.ts\napps/worker/src/index.ts"}
      />
      <MemoryField
        {...field("sourceCommit")}
        label="Source commit (optional)"
        className="font-mono text-2xs"
        maxLength={PROJECT_MEMORY_REFERENCE_MAX}
        placeholder="e.g. 9c359c4"
      />
    </>
  );
}

function submitLabel(saving: boolean, editing: ProjectMemoryEntry | null): string {
  if (saving) return "Saving...";
  return editing ? "Save authoritative edit" : "Create entry";
}

export function ProjectMemoryEntryDialog(props: ProjectMemoryEntryDialogProps) {
  const { editing, onClose } = props;
  const headingId = useId();
  const form = useEntryForm(props);

  return (
    <MemoryDialog headingId={headingId} closeLabel="Close memory entry dialog" widthClass="max-w-lg" onClose={onClose}>
      <h2 id={headingId} className="m-0 mb-3 pr-6 font-display text-lg font-bold text-ink">
        {editing ? "Edit memory entry" : "New memory entry"}
      </h2>

      <p className="m-0 mb-4 flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-2.5 py-2 text-2xs text-ink-2">
        <ShieldCheck size={14} className="shrink-0 text-accent-ink" aria-hidden="true" />
        Human edits are marked authoritative. The memory curator will never overwrite them.
      </p>

      <form className="flex flex-col gap-3.5" onSubmit={(e) => void form.handleSubmit(e)} noValidate>
        <ClassificationFields {...form} />
        <ContentFields {...form} />
        <MemoryDialogFooter
          error={form.error}
          saving={form.saving}
          submitLabel={submitLabel(form.saving, editing)}
          onClose={onClose}
        />
      </form>
    </MemoryDialog>
  );
}
