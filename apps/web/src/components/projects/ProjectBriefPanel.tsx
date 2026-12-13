import { PROJECT_BRIEF_CHAR_MAX } from "@bitig/core";
import type { ProjectBrief } from "../../services/project-memory";
import { Markdown } from "../Markdown";
import { useProjectBrief } from "./project-brief-hooks";
import { ACTION_CLASS } from "./ProjectMemoryFilters";

const BADGE_CLASS =
  "inline-flex items-center rounded-full border border-line px-2 py-0.5 text-2xs font-medium text-ink-2";
const STALE_HINT = "Project memory changed after this brief was generated. The next role-bound run regenerates it.";
const EMPTY_HINT =
  "No brief yet. Bitig generates one automatically on the next role-bound run once this project has active memory entries.";
const EDITOR_ROWS = 12;

interface ProjectBriefPanelProps {
  readonly projectId: string;
  /** Human editors can edit, pin, and unpin; viewers see the brief read-only. */
  readonly canEdit: boolean;
}

type BriefState = ReturnType<typeof useProjectBrief>;

function BriefBadges({ brief }: { readonly brief: ProjectBrief }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-2xs text-ink-3">
      <span className={BADGE_CLASS}>{brief.pinned ? "Pinned" : "Auto-generated"}</span>
      {brief.stale && (
        <span className={BADGE_CLASS} title={STALE_HINT}>
          Stale
        </span>
      )}
      <span>Generated {new Date(brief.generatedAt).toLocaleString()}</span>
    </div>
  );
}

function BriefEditor({ state, draft }: { readonly state: BriefState; readonly draft: string }) {
  const trimmed = draft.trim();
  const overLimit = draft.length > PROJECT_BRIEF_CHAR_MAX;
  const cannotSave = state.busy || trimmed.length === 0 || overLimit;

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (cannotSave) return;
        void state.save(trimmed);
      }}
    >
      <label htmlFor="project-brief-draft" className="text-2xs font-medium text-ink-2">
        Brief (Markdown)
      </label>
      <textarea
        id="project-brief-draft"
        rows={EDITOR_ROWS}
        value={draft}
        aria-describedby="project-brief-counter"
        aria-invalid={overLimit}
        onChange={(event) => {
          state.changeDraft(event.target.value);
        }}
        className="w-full rounded-md border border-line bg-surface p-2 font-mono text-xs text-ink-2"
      />
      <p id="project-brief-counter" className={`m-0 text-2xs ${overLimit ? "text-danger" : "text-ink-3"}`}>
        {draft.length} / {PROJECT_BRIEF_CHAR_MAX} characters
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" className={ACTION_CLASS} disabled={cannotSave}>
          Save &amp; pin
        </button>
        <button type="button" className={ACTION_CLASS} disabled={state.busy} onClick={state.cancelEditing}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function BriefControls({ state }: { readonly state: BriefState }) {
  const pinned = state.brief?.pinned === true;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={ACTION_CLASS}
          disabled={state.busy}
          onClick={() => {
            state.startEditing();
          }}
        >
          Edit &amp; pin
        </button>
        {pinned && (
          <button
            type="button"
            className={ACTION_CLASS}
            disabled={state.busy}
            onClick={() => {
              void state.unpin();
            }}
          >
            Unpin
          </button>
        )}
      </div>
      {pinned && (
        <p className="m-0 text-2xs text-ink-3">
          Unpinning reverts to the auto-generated brief, which regenerates from active memory on the next role-bound
          run.
        </p>
      )}
    </div>
  );
}

function BriefContent({ state, canEdit }: { readonly state: BriefState; readonly canEdit: boolean }) {
  if (canEdit && state.draft !== null) {
    return <BriefEditor state={state} draft={state.draft} />;
  }
  if (!state.brief) {
    return (
      <>
        <p className="m-0 text-xs text-ink-3">{EMPTY_HINT}</p>
        {canEdit && <BriefControls state={state} />}
      </>
    );
  }
  return (
    <>
      <BriefBadges brief={state.brief} />
      <Markdown content={state.brief.body} />
      {canEdit && <BriefControls state={state} />}
    </>
  );
}

export function ProjectBriefPanel({ projectId, canEdit }: ProjectBriefPanelProps) {
  const state = useProjectBrief(projectId);
  return (
    <section aria-labelledby="project-brief-title" className="mb-5 flex flex-col gap-3">
      <div>
        <h3 id="project-brief-title" className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Project brief
        </h3>
        <p className="m-0 mt-0.5 text-2xs text-ink-3">
          The short summary every role-bound run starts with, built from active project memory.
        </p>
      </div>
      {!state.loaded && <p className="m-0 text-xs text-ink-3">Loading project brief...</p>}
      {state.loadError && (
        <p role="alert" className="m-0 text-xs text-danger">
          {state.loadError}
        </p>
      )}
      {state.loaded && !state.loadError && <BriefContent state={state} canEdit={canEdit} />}
      {state.actionError && (
        <p role="alert" className="m-0 text-xs text-danger">
          {state.actionError}
        </p>
      )}
    </section>
  );
}
