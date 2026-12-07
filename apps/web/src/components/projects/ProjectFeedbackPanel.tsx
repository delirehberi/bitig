import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { Plus } from "lucide-react";
import type { FeedbackFormSummary } from "@bitig/api-client";
import { useApiStorage } from "../../hooks/useStorage";
import { FeedbackFormCard, type ConfirmAction, type CopyKind } from "./FeedbackFormCard";
import { FeedbackFormDialog } from "./FeedbackFormDialog";
import { draftToCreateInput, draftToUpdatePatch, type FeedbackFormDraft } from "./feedback-form-draft";

const ICON_SIZE = 12;
const ACTION_CLASS =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 hover:bg-paper-2 disabled:opacity-50";
const LOAD_ERROR = "Could not load feedback forms.";
const CLIPBOARD_UNAVAILABLE = "Clipboard is not available in this browser.";
const COPY_NOTICE_LABELS: Record<CopyKind, string> = {
  link: "Link copied.",
  iframe: "iframe snippet copied.",
  script: "Script snippet copied.",
};

interface DialogTarget {
  readonly editing: FeedbackFormSummary | null;
}

export interface ProjectFeedbackPanelProps {
  readonly projectId: string;
  /** Editors and above can change forms; viewers see the list and copy or preview links only. */
  readonly canEdit: boolean;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.length > 0 ? err.message : fallback;
}

function useLoadedFeedbackForms(projectId: string) {
  const storage = useApiStorage();
  const [forms, setForms] = useState<FeedbackFormSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    storage
      .listFeedbackForms(projectId, { signal: controller.signal })
      .then((loaded) => {
        setForms(loaded);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setLoadError(errorMessage(err, LOAD_ERROR));
      });
    return () => {
      controller.abort();
    };
  }, [storage, projectId]);

  function replaceForm(updated: FeedbackFormSummary): void {
    setForms((prev) => prev?.map((form) => (form.id === updated.id ? updated : form)) ?? prev);
  }

  return { storage, forms, setForms, loadError, replaceForm };
}

function useFeedbackMessages() {
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  function clearFeedbackMessages() {
    setNotice(null);
    setActionError(null);
  }

  async function copyText(text: string, kind: CopyKind): Promise<void> {
    clearFeedbackMessages();
    const clipboard = (navigator as Partial<Navigator>).clipboard;
    if (!clipboard) {
      setActionError(CLIPBOARD_UNAVAILABLE);
      return;
    }
    try {
      await clipboard.writeText(text);
      setNotice(COPY_NOTICE_LABELS[kind]);
    } catch (err) {
      setActionError(errorMessage(err, "Could not copy to the clipboard."));
    }
  }

  return { notice, setNotice, actionError, setActionError, clearFeedbackMessages, copyText };
}

function useFormDialogSaver(options: {
  readonly projectId: string;
  readonly storage: ReturnType<typeof useApiStorage>;
  readonly setForms: Dispatch<SetStateAction<FeedbackFormSummary[] | null>>;
  readonly replaceForm: (updated: FeedbackFormSummary) => void;
  readonly setNotice: (next: string | null) => void;
}) {
  const [dialog, setDialog] = useState<DialogTarget | null>(null);

  async function saveDraft(draft: FeedbackFormDraft): Promise<void> {
    const editing = dialog?.editing ?? null;
    if (editing) {
      options.replaceForm(await options.storage.updateFeedbackForm(editing.id, draftToUpdatePatch(draft, editing)));
    } else {
      const created = await options.storage.createFeedbackForm(options.projectId, draftToCreateInput(draft));
      options.setForms((prev) => [...(prev ?? []), created]);
    }
    setDialog(null);
    options.setNotice(editing ? "Form saved." : "Form created.");
  }

  return { dialog, setDialog, saveDraft };
}

function useFeedbackPanelController(projectId: string) {
  const { storage, forms, setForms, loadError, replaceForm } = useLoadedFeedbackForms(projectId);
  const msg = useFeedbackMessages();
  const dlg = useFormDialogSaver({ projectId, storage, setForms, replaceForm, setNotice: msg.setNotice });
  const [confirm, setConfirm] = useState<ConfirmAction | null>(null);
  const [busyFormId, setBusyFormId] = useState<string | null>(null);

  async function runFormAction(formId: string, action: () => Promise<void>): Promise<void> {
    msg.clearFeedbackMessages();
    setBusyFormId(formId);
    try {
      await action();
    } catch (err) {
      msg.setActionError(errorMessage(err, "The change could not be saved."));
    } finally {
      setBusyFormId(null);
    }
  }

  function toggleEnabled(form: FeedbackFormSummary): Promise<void> {
    return runFormAction(form.id, async () => {
      replaceForm(await storage.updateFeedbackForm(form.id, { enabled: !form.enabled }));
      msg.setNotice(form.enabled ? "Form paused." : "Form is accepting submissions.");
    });
  }

  function confirmPending(pending: ConfirmAction): Promise<void> {
    return runFormAction(pending.form.id, async () => {
      if (pending.kind === "rotate") {
        replaceForm(await storage.rotateFeedbackFormPublicId(pending.form.id));
        setConfirm(null);
        msg.setNotice("Link rotated. The old link and embeds no longer work.");
        return;
      }
      await storage.deleteFeedbackForm(pending.form.id);
      setForms((prev) => prev?.filter((item) => item.id !== pending.form.id) ?? prev);
      setConfirm(null);
      msg.setNotice("Form deleted.");
    });
  }

  return {
    forms,
    loadError,
    ...dlg,
    confirm,
    setConfirm,
    busyFormId,
    ...msg,
    toggleEnabled,
    confirmPending,
  };
}

function FeedbackFormsList({
  canEdit,
  ctrl,
}: {
  readonly canEdit: boolean;
  readonly ctrl: ReturnType<typeof useFeedbackPanelController>;
}) {
  const { forms, loadError, confirm, busyFormId } = ctrl;
  return (
    <>
      {loadError && (
        <p role="alert" className="m-0 text-2xs text-danger">
          {loadError}
        </p>
      )}
      {forms === null && !loadError && <p className="m-0 text-xs text-ink-3">Loading feedback forms...</p>}
      {forms !== null && forms.length === 0 && <p className="m-0 text-xs text-ink-3">No feedback forms yet.</p>}
      {forms?.map((form) => (
        <FeedbackFormCard
          key={form.id}
          form={form}
          canEdit={canEdit}
          isBusy={busyFormId === form.id}
          pending={confirm?.form.id === form.id ? confirm : null}
          onCopy={(text, kind) => {
            void ctrl.copyText(text, kind);
          }}
          onEdit={(target) => {
            ctrl.clearFeedbackMessages();
            ctrl.setDialog({ editing: target });
          }}
          onToggleEnabled={(target) => {
            void ctrl.toggleEnabled(target);
          }}
          onRequestConfirm={(next) => {
            ctrl.clearFeedbackMessages();
            ctrl.setConfirm(next);
          }}
          onConfirmPending={(pending) => {
            void ctrl.confirmPending(pending);
          }}
          onCancelConfirm={() => {
            ctrl.setConfirm(null);
          }}
        />
      ))}
    </>
  );
}

/** Lists a project's feedback forms with their embed snippets and, for editors, the management actions. */
export function ProjectFeedbackPanel({ projectId, canEdit }: ProjectFeedbackPanelProps) {
  const ctrl = useFeedbackPanelController(projectId);

  return (
    <section aria-labelledby="project-feedback-title" className="mb-5 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="project-feedback-title" className="m-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          Feedback forms
        </h3>
        {canEdit && ctrl.forms !== null && (
          <button
            type="button"
            onClick={() => {
              ctrl.clearFeedbackMessages();
              ctrl.setDialog({ editing: null });
            }}
            className={ACTION_CLASS}
          >
            <Plus size={ICON_SIZE} aria-hidden="true" />
            New form
          </button>
        )}
      </div>

      <FeedbackFormsList canEdit={canEdit} ctrl={ctrl} />

      {ctrl.notice && (
        <p role="status" className="m-0 text-2xs text-ink-3">
          {ctrl.notice}
        </p>
      )}
      {ctrl.actionError && (
        <p role="alert" className="m-0 text-2xs text-danger">
          {ctrl.actionError}
        </p>
      )}

      {ctrl.dialog && (
        <FeedbackFormDialog
          editing={ctrl.dialog.editing}
          onClose={() => {
            ctrl.setDialog(null);
          }}
          onSave={ctrl.saveDraft}
        />
      )}
    </section>
  );
}
