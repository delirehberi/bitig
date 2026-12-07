import { useEffect, useState } from "react";
import { Gauge, Plus, Save } from "lucide-react";
import {
  fetchRunLevels,
  RunOrchestrationApiError,
  saveRunLevels,
  type RunLevelsResponse,
} from "../../services/run-orchestration";
import { draftsFromServer, removedKeys, toSaveInput, validateDrafts, type LevelDraft } from "./run-levels-draft";
import { TaskLevelReplacementGroup, TaskLevelRow, type ReplacementPrompt } from "./TaskLevelsRows";

interface TaskLevelsEditorProps {
  readonly orgSlug: string;
  readonly onSaved?: ((response: RunLevelsResponse) => void) | undefined;
}

const NEW_LEVEL_LABEL = "New level";

function nextRowId(): string {
  return `new:${crypto.randomUUID()}`;
}

function moveDraftRow(prev: LevelDraft[] | null, index: number, direction: -1 | 1): LevelDraft[] | null {
  if (!prev) return prev;
  const target = index + direction;
  if (target < 0 || target >= prev.length) return prev;
  const next = [...prev];
  const [row] = next.splice(index, 1);
  if (row) next.splice(target, 0, row);
  return next;
}

function buildReplacementPrompt(
  savedKeys: readonly string[],
  currentDrafts: readonly LevelDraft[],
  replacementKeys?: Record<string, string>,
): ReplacementPrompt | null {
  const removed = removedKeys(savedKeys, currentDrafts);
  if (removed.length === 0) return null;
  const fallback = toSaveInput(currentDrafts).keys[0] ?? "";
  return {
    removed,
    choices: Object.fromEntries(removed.map((key) => [key, replacementKeys?.[key] ?? fallback])),
  };
}

function useTaskLevelsData(orgSlug: string) {
  const [drafts, setDrafts] = useState<LevelDraft[] | null>(null);
  const [savedKeys, setSavedKeys] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchRunLevels(orgSlug, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setDrafts(draftsFromServer(res.levels));
        setSavedKeys(res.levels.map((l) => l.key));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load task levels.");
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug]);

  return { drafts, setDrafts, savedKeys, setSavedKeys, error, setError };
}

function createDraftMutations(
  setDrafts: React.Dispatch<React.SetStateAction<LevelDraft[] | null>>,
  clearNotice: () => void,
) {
  return {
    update: (rowId: string, patch: Partial<LevelDraft>) => {
      setDrafts((prev) => (prev ? prev.map((d) => (d.rowId === rowId ? { ...d, ...patch } : d)) : prev));
      clearNotice();
    },
    move: (index: number, direction: -1 | 1) => {
      setDrafts((prev) => moveDraftRow(prev, index, direction));
      clearNotice();
    },
    remove: (rowId: string) => {
      setDrafts((prev) => (prev ? prev.filter((d) => d.rowId !== rowId) : prev));
      clearNotice();
    },
    add: () => {
      setDrafts((prev) => [
        ...(prev ?? []),
        { rowId: nextRowId(), key: undefined, label: NEW_LEVEL_LABEL, description: "" },
      ]);
      clearNotice();
    },
  };
}

function useTaskLevelsEditor(orgSlug: string, onSaved: TaskLevelsEditorProps["onSaved"]) {
  const data = useTaskLevelsData(orgSlug);
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [replacement, setReplacement] = useState<ReplacementPrompt | null>(null);
  const mutations = createDraftMutations(data.setDrafts, () => {
    setNotice(null);
  });

  async function save(currentDrafts: LevelDraft[], replacementKeys?: Record<string, string>) {
    setIsSaving(true);
    data.setError(null);
    setNotice(null);
    try {
      const saved = await saveRunLevels(orgSlug, toSaveInput(currentDrafts, replacementKeys).input);
      data.setDrafts(draftsFromServer(saved.levels));
      data.setSavedKeys(saved.levels.map((l) => l.key));
      setReplacement(null);
      setNotice("Task levels saved.");
      onSaved?.(saved);
    } catch (err) {
      const prompt =
        err instanceof RunOrchestrationApiError && err.needsReplacementLevel
          ? buildReplacementPrompt(data.savedKeys, currentDrafts, replacementKeys)
          : null;
      if (prompt) setReplacement(prompt);
      else data.setError(err instanceof Error ? err.message : "Could not save task levels.");
    } finally {
      setIsSaving(false);
    }
  }

  return {
    drafts: data.drafts,
    error: data.error,
    isSaving,
    notice,
    replacement,
    setReplacement,
    ...mutations,
    save,
  };
}

function TaskLevelsLoading({ error }: { readonly error: string | null }) {
  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">Task levels</h2>
      {error ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {error}
        </p>
      ) : (
        <p className="m-0 text-xs text-ink-3">Loading task levels…</p>
      )}
    </section>
  );
}

function TaskLevelsSectionHeader({ error, notice }: { readonly error: string | null; readonly notice: string | null }) {
  return (
    <>
      <h2
        id="org-task-levels-heading"
        className="m-0 mb-1 flex items-center gap-2 font-display text-base font-bold text-ink"
      >
        <Gauge size={16} aria-hidden="true" className="text-accent-ink" />
        Task levels
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Ordered from cheapest to strongest. The AI router reads each &quot;when to use&quot; description to pick a
        level, and &quot;Retry on the next level up&quot; moves one row down. Map models to levels in Model levels
        below.
      </p>
      {error && (
        <div
          role="alert"
          className="mb-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}
      {notice && (
        <p role="status" className="m-0 mb-3 text-xs text-ink-2">
          {notice}
        </p>
      )}
    </>
  );
}

interface TaskLevelsFooterProps {
  readonly isSaving: boolean;
  readonly disableSave: boolean;
  readonly onAdd: () => void;
  readonly onSave: () => void;
}

function TaskLevelsFooter({ isSaving, disableSave, onAdd, onSave }: TaskLevelsFooterProps) {
  return (
    <div className="mt-4 flex flex-wrap justify-between gap-2">
      <button
        type="button"
        onClick={onAdd}
        disabled={isSaving}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        <Plus size={14} aria-hidden="true" />
        Add level
      </button>
      <button
        type="button"
        onClick={onSave}
        disabled={disableSave}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
      >
        <Save size={14} aria-hidden="true" />
        {isSaving ? "Saving…" : "Save task levels"}
      </button>
    </div>
  );
}

function TaskLevelsList({
  drafts,
  editor,
}: {
  readonly drafts: readonly LevelDraft[];
  readonly editor: ReturnType<typeof useTaskLevelsEditor>;
}) {
  return (
    <ol className="m-0 flex list-none flex-col gap-3 p-0">
      {drafts.map((draft, index) => (
        <TaskLevelRow
          key={draft.rowId}
          draft={draft}
          index={index}
          total={drafts.length}
          isSaving={editor.isSaving}
          onUpdate={(patch) => {
            editor.update(draft.rowId, patch);
          }}
          onMove={(dir) => {
            editor.move(index, dir);
          }}
          onRemove={() => {
            editor.remove(draft.rowId);
          }}
        />
      ))}
    </ol>
  );
}

/**
 * Organisation Task levels editor (#BIT-188, owners only): add, rename, reorder and remove levels, and
 * write each level's "when to use" description (what the AI router reads). Which models run at each
 * level is set in the model level grid (BIT-296).
 */
export function TaskLevelsEditor({ orgSlug, onSaved }: TaskLevelsEditorProps) {
  const editor = useTaskLevelsEditor(orgSlug, onSaved);
  if (!editor.drafts) return <TaskLevelsLoading error={editor.error} />;
  const currentDrafts = editor.drafts;
  const validationError = validateDrafts(currentDrafts);
  const keptChoices = toSaveInput(currentDrafts).keys.map((key, index) => {
    const label = currentDrafts[index]?.label.trim();
    return { key, label: label && label.length > 0 ? label : key };
  });

  return (
    <section
      aria-labelledby="org-task-levels-heading"
      className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <TaskLevelsSectionHeader error={editor.error} notice={editor.notice} />
      <TaskLevelsList drafts={currentDrafts} editor={editor} />
      {editor.replacement && (
        <TaskLevelReplacementGroup
          replacement={editor.replacement}
          keptChoices={keptChoices}
          isSaving={editor.isSaving}
          onChange={editor.setReplacement}
          onConfirm={(choices) => void editor.save(currentDrafts, choices)}
          onCancel={() => {
            editor.setReplacement(null);
          }}
        />
      )}
      {validationError && <p className="m-0 mt-3 text-xs text-danger">{validationError}</p>}
      <TaskLevelsFooter
        isSaving={editor.isSaving}
        disableSave={editor.isSaving || validationError !== undefined || editor.replacement !== null}
        onAdd={editor.add}
        onSave={() => void editor.save(currentDrafts)}
      />
    </section>
  );
}
