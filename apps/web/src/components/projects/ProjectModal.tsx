import type { CreateProjectInput, Project, T3HostConnectionStatus } from "@bitig/core";
import { FolderKanban, X } from "lucide-react";
import { ProjectCoreFields, ProjectLinksFieldset } from "./ProjectModalFields";
import { ProjectModalHostFolderSection } from "./ProjectModalHostFolderSection";
import {
  useHostFolderDraft,
  useProjectDraftFields,
  useProjectModalSubmit,
  type ProjectModalSubmitExtras,
} from "./useProjectModalForm";

export type { ProjectModalSubmitExtras } from "./useProjectModalForm";

interface ProjectModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (input: CreateProjectInput, extras?: ProjectModalSubmitExtras) => Promise<void>;
  readonly project?: Project | null;
  /**
   * Shows the optional host folder field when creating a project. Set only for an organisation
   * owner with a connected T3 host.
   */
  readonly hostFolderEnabled?: boolean;
  /** Connected T3 hosts available in the organisation (#BIT-152). */
  readonly hosts?: readonly T3HostConnectionStatus[] | undefined;
  /** True while connected T3 hosts are being loaded (#BIT-152). */
  readonly isHostsLoading?: boolean | undefined;
}

const ICON_SIZE = 16;

function ModalHeader({ isEditing, onClose }: { readonly isEditing: boolean; readonly onClose: () => void }) {
  return (
    <>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close dialog"
        className="absolute top-4 right-4 text-ink-3 transition-colors hover:text-ink"
      >
        <X size={ICON_SIZE} />
      </button>
      <div className="mb-5 flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          <FolderKanban size={18} />
        </div>
        <div>
          <h2 id="project-modal-title" className="m-0 font-display text-lg font-bold text-ink">
            {isEditing ? "Edit Project" : "New Project"}
          </h2>
          <p className="m-0 text-xs text-ink-3">Every task belongs to a project</p>
        </div>
      </div>
    </>
  );
}

function ModalActions({
  isEditing,
  isSubmitting,
  onClose,
}: {
  readonly isEditing: boolean;
  readonly isSubmitting: boolean;
  readonly onClose: () => void;
}) {
  const submitLabel = isSubmitting ? "Saving\u2026" : isEditing ? "Save Changes" : "Create Project";
  return (
    <div className="mt-2 flex items-center justify-end gap-2">
      <button
        type="button"
        onClick={onClose}
        disabled={isSubmitting}
        className="rounded-md border border-rule px-3 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink"
      >
        Cancel
      </button>
      <button
        type="submit"
        disabled={isSubmitting}
        className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submitLabel}
      </button>
    </div>
  );
}

interface ProjectModalFormProps {
  readonly props: ProjectModalProps;
  readonly isEditing: boolean;
  readonly showHostFolder: boolean;
  readonly draft: ReturnType<typeof useProjectDraftFields>;
  readonly hostDraft: ReturnType<typeof useHostFolderDraft>;
  readonly submission: ReturnType<typeof useProjectModalSubmit>;
}

function ProjectModalForm(formProps: ProjectModalFormProps) {
  const { props, isEditing, showHostFolder, draft, hostDraft, submission } = formProps;
  return (
    <form
      onSubmit={(e) => {
        void submission.handleSubmit(e);
      }}
      className="flex flex-col gap-4"
    >
      <ProjectCoreFields
        name={draft.name}
        projectKey={draft.key}
        existingKey={props.project?.key}
        kind={draft.kind}
        runNotificationLevel={draft.runNotificationLevel}
        description={draft.description}
        isEditing={isEditing}
        isSubmitting={submission.isSubmitting}
        onNameChange={(next) => {
          draft.setName(next);
          hostDraft.clearFolderFeedback();
        }}
        onKeyChange={draft.setKey}
        onKindChange={draft.setKind}
        onNotificationLevelChange={draft.setRunNotificationLevel}
        onDescriptionChange={draft.setDescription}
      />
      {showHostFolder && (
        <ProjectModalHostFolderSection
          hosts={props.hosts}
          isHostsLoading={Boolean(props.isHostsLoading)}
          name={draft.name}
          isSubmitting={submission.isSubmitting}
          hostDraft={hostDraft}
        />
      )}
      <ProjectLinksFieldset
        resources={draft.resources}
        isSubmitting={submission.isSubmitting}
        onResourcesChange={draft.setResources}
      />
      <ModalActions isEditing={isEditing} isSubmitting={submission.isSubmitting} onClose={props.onClose} />
    </form>
  );
}

export function ProjectModal(props: ProjectModalProps) {
  const isEditing = Boolean(props.project);
  const showHostFolder = Boolean(props.hostFolderEnabled) && !isEditing;
  const draft = useProjectDraftFields(props.project);
  const hostDraft = useHostFolderDraft({ hosts: props.hosts, name: draft.name, showHostFolder });
  const submission = useProjectModalSubmit({
    project: props.project,
    isEditing,
    ...draft,
    showHostFolder,
    displayedFolderPath: hostDraft.displayedFolderPath,
    selectedHost: hostDraft.selectedHost,
    onSubmit: props.onSubmit,
    onClose: props.onClose,
  });

  if (!props.isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-modal-title"
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
    >
      <div className="relative max-h-[90vh] w-full max-w-md overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg">
        <ModalHeader isEditing={isEditing} onClose={props.onClose} />
        {submission.error && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
          >
            {submission.error}
          </div>
        )}
        <ProjectModalForm
          props={props}
          isEditing={isEditing}
          showHostFolder={showHostFolder}
          draft={draft}
          hostDraft={hostDraft}
          submission={submission}
        />
      </div>
    </div>
  );
}
