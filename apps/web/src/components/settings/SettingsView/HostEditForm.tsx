import { Save, X } from "lucide-react";
import type { T3HostKind } from "@bitig/core";
import type { HostEditor } from "./useHostEditor";

function KindField({ hostId, draft }: { readonly hostId: string; readonly draft: HostEditor["draft"] }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={`host-kind-${hostId}`} className="text-2xs font-semibold text-ink-2">
        Host kind
      </label>
      <select
        id={`host-kind-${hostId}`}
        value={draft.kind}
        onChange={(e) => {
          draft.changeKind(e.target.value as T3HostKind);
        }}
        className="rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 text-xs text-ink focus-visible:outline-focus"
      >
        <option value="user">User host (~/www)</option>
        <option value="container">Container (/var/www)</option>
      </select>
    </div>
  );
}

function EditFields({ hostId, editor }: { readonly hostId: string; readonly editor: HostEditor }) {
  const { label, setLabel, draft } = editor;
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={`host-label-${hostId}`} className="text-2xs font-semibold text-ink-2">
          Host label
        </label>
        <input
          id={`host-label-${hostId}`}
          type="text"
          value={label}
          onChange={(e) => {
            setLabel(e.target.value);
          }}
          placeholder="Laptop"
          className="rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 text-xs text-ink focus-visible:outline-focus"
        />
      </div>

      <KindField hostId={hostId} draft={draft} />

      <div className="flex flex-col gap-1">
        <label htmlFor={`host-root-${hostId}`} className="text-2xs font-semibold text-ink-2">
          Projects root
        </label>
        <input
          id={`host-root-${hostId}`}
          type="text"
          required
          value={draft.projectsRoot}
          onChange={(e) => {
            draft.changeProjectsRoot(e.target.value);
          }}
          className="rounded-md border border-rule bg-paper-2 px-2.5 py-1.5 font-mono text-xs text-ink focus-visible:outline-focus"
        />
      </div>
    </>
  );
}

export function HostEditForm({
  hostId,
  editor,
  isSubmitting,
}: {
  readonly hostId: string;
  readonly editor: HostEditor;
  readonly isSubmitting: boolean;
}) {
  return (
    <form
      onSubmit={(e) => {
        void editor.save(e);
      }}
      className="grid grid-cols-1 gap-3 rounded-md border border-rule bg-paper p-3 sm:grid-cols-3"
    >
      <EditFields hostId={hostId} editor={editor} />

      <div className="flex items-center justify-end gap-2 sm:col-span-3">
        <button
          type="button"
          onClick={editor.cancel}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2.5 py-1 text-xs font-semibold text-ink-2 hover:bg-paper-3"
        >
          <X size={12} aria-hidden="true" />
          Cancel
        </button>
        <button
          type="submit"
          disabled={isSubmitting}
          className="inline-flex items-center gap-1 rounded-md bg-accent px-3 py-1 text-xs font-semibold text-paper hover:bg-accent-ink disabled:opacity-50"
        >
          <Save size={12} aria-hidden="true" />
          Save host
        </button>
      </div>
    </form>
  );
}
