import { useId, useState, type SyntheticEvent } from "react";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import {
  PROJECT_MEMORY_BODY_MAX,
  PROJECT_MEMORY_TITLE_MAX,
  type ProjectMemoryContradiction,
  type ProjectMemoryContradictionAction,
  type ProjectMemoryEntry,
  type ResolveProjectMemoryContradictionInput,
} from "@bitig/core";
import { parseAnchorsText, parseTagsText } from "./memory-draft";
import { MemoryDialog, MemoryDialogFooter, MemoryField } from "./MemoryDialog";
import { CuratorNote, EntryComparison, ResolutionActions } from "./ProjectMemoryContradictionSections";

interface ProjectMemoryContradictionDialogProps {
  readonly entry: ProjectMemoryEntry;
  readonly sourceTaskLabel?: string | null | undefined;
  readonly sourceRoleLabel?: string | null | undefined;
  readonly onClose: () => void;
  readonly onResolve: (input: ResolveProjectMemoryContradictionInput) => Promise<void>;
}

interface Content {
  readonly title: string;
  readonly body: string;
  readonly tagsText: string;
  readonly anchorsText: string;
}

/** The editable final content an action starts from: the entry as it is, or the curator's proposal. */
function startingContent(entry: ProjectMemoryEntry, action: ProjectMemoryContradictionAction): Content {
  const proposed = action === "keep_existing" ? undefined : entry.contradiction;
  return {
    title: proposed?.proposedTitle ?? entry.title,
    body: proposed?.proposedBody ?? entry.body,
    tagsText: (proposed?.proposedTags ?? entry.tags).join(", "),
    anchorsText: (proposed?.proposedAnchors ?? entry.anchors).join("\n"),
  };
}

function useResolutionForm({ entry, onResolve }: ProjectMemoryContradictionDialogProps) {
  const [action, setAction] = useState<ProjectMemoryContradictionAction>("apply_proposed");
  const [content, setContent] = useState<Content>(() => startingContent(entry, "apply_proposed"));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function selectAction(next: ProjectMemoryContradictionAction): void {
    setAction(next);
    setContent(startingContent(entry, next));
  }

  const field = (key: keyof Content) => ({
    value: content[key],
    disabled: saving,
    onChange: (value: string) => {
      setContent((prev) => ({ ...prev, [key]: value }));
    },
  });

  async function handleSubmit(event: SyntheticEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const title = content.title.trim();
    const body = content.body.trim();
    if (title.length === 0 || body.length === 0) {
      setError("Title and details cannot be empty.");
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const tags = parseTagsText(content.tagsText);
      await onResolve({ action, title, body, tags, anchors: parseAnchorsText(content.anchorsText) });
    } catch (err) {
      setError(err instanceof Error && err.message.length > 0 ? err.message : "Could not resolve contradiction.");
    } finally {
      setSaving(false);
    }
  }

  return { action, error, saving, selectAction, field, handleSubmit };
}

function ResolutionForm(props: ProjectMemoryContradictionDialogProps) {
  const form = useResolutionForm(props);
  return (
    <form className="flex flex-col gap-3" onSubmit={(e) => void form.handleSubmit(e)} noValidate>
      <ResolutionActions action={form.action} saving={form.saving} onSelect={form.selectAction} />
      <MemoryField {...form.field("title")} label="Final title" maxLength={PROJECT_MEMORY_TITLE_MAX} />
      <MemoryField
        {...form.field("body")}
        label="Final details"
        rows={3}
        className="min-h-20 resize-y"
        maxLength={PROJECT_MEMORY_BODY_MAX}
      />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MemoryField {...form.field("tagsText")} label="Final tags" />
        <MemoryField
          {...form.field("anchorsText")}
          label="Final anchors (one per line)"
          rows={2}
          className="font-mono text-2xs"
        />
      </div>

      <p className="m-0 flex items-center gap-1.5 text-2xs text-ink-3">
        <ShieldCheck size={13} className="shrink-0 text-accent-ink" aria-hidden="true" />
        Resolving marks the resulting entry verified and authoritative so the curator never overwrites it.
      </p>

      <MemoryDialogFooter
        error={form.error}
        saving={form.saving}
        submitLabel={form.saving ? "Resolving..." : "Confirm resolution"}
        onClose={props.onClose}
      />
    </form>
  );
}

function DialogBody(props: ProjectMemoryContradictionDialogProps & { contradiction: ProjectMemoryContradiction }) {
  return (
    <>
      <CuratorNote
        contradiction={props.contradiction}
        sourceTaskLabel={props.sourceTaskLabel}
        sourceRoleLabel={props.sourceRoleLabel}
      />
      <EntryComparison entry={props.entry} contradiction={props.contradiction} />
      <ResolutionForm {...props} />
    </>
  );
}

export function ProjectMemoryContradictionDialog(props: ProjectMemoryContradictionDialogProps) {
  const headingId = useId();
  const { contradiction } = props.entry;
  if (!contradiction) return null;

  return (
    <MemoryDialog
      headingId={headingId}
      closeLabel="Close contradiction resolution dialog"
      widthClass="max-w-2xl"
      onClose={props.onClose}
    >
      <h2 id={headingId} className="m-0 mb-2 flex items-center gap-2 pr-6 font-display text-lg font-bold text-ink">
        <AlertTriangle size={18} className="shrink-0 text-danger" aria-hidden="true" />
        Resolve flagged contradiction
      </h2>
      <DialogBody {...props} contradiction={contradiction} />
    </MemoryDialog>
  );
}
