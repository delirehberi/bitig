import type { Project, TaskPriority, WebhookProvider } from "@bitig/core";
import type { SyntheticEvent } from "react";
import { WebhookDefaultsFields, WebhookMappingFieldset, WebhookTargetFields } from "./WebhookModalFields";

export interface WebhookFormValues {
  readonly projectId: string;
  readonly name: string;
  readonly provider: WebhookProvider;
  readonly enabled: boolean;
  readonly defaultPriority: TaskPriority | "";
  readonly defaultLabelsInput: string;
  readonly titlePath: string;
  readonly descriptionPath: string;
  readonly priorityPath: string;
  readonly labelsPath: string;
}

interface FormBodyProps {
  readonly values: WebhookFormValues;
  readonly projects: readonly Project[];
  readonly isEditing: boolean;
  readonly isSubmitting: boolean;
  readonly onPatch: (patch: Partial<WebhookFormValues>) => void;
  readonly onClose: () => void;
  readonly onSubmit: (e: SyntheticEvent<HTMLFormElement>) => void;
}

function WebhookEnabledCheckbox({
  enabled,
  isSubmitting,
  onToggleEnabled,
}: {
  readonly enabled: boolean;
  readonly isSubmitting: boolean;
  readonly onToggleEnabled: (enabled: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <input
        id="webhook-enabled"
        type="checkbox"
        checked={enabled}
        onChange={(e) => {
          onToggleEnabled(e.target.checked);
        }}
        className="rounded border-rule text-accent focus-visible:outline-focus"
        disabled={isSubmitting}
      />
      <label htmlFor="webhook-enabled" className="text-xs font-semibold text-ink-2">
        Enabled <span className="font-normal text-ink-3">(accept incoming webhook deliveries)</span>
      </label>
    </div>
  );
}

function WebhookModalFooterActions({
  isEditing,
  isSubmitting,
  hasProjects,
  onClose,
}: {
  readonly isEditing: boolean;
  readonly isSubmitting: boolean;
  readonly hasProjects: boolean;
  readonly onClose: () => void;
}) {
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
        disabled={isSubmitting || !hasProjects}
        className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {isSubmitting ? "Saving…" : isEditing ? "Save Changes" : "Create Webhook"}
      </button>
    </div>
  );
}

function WebhookTargetAndDefaults({
  values,
  projects,
  isEditing,
  isSubmitting,
  onPatch,
}: Pick<FormBodyProps, "values" | "projects" | "isEditing" | "isSubmitting" | "onPatch">) {
  return (
    <>
      <WebhookTargetFields
        projects={projects}
        projectId={values.projectId}
        provider={values.provider}
        name={values.name}
        isEditing={isEditing}
        isSubmitting={isSubmitting}
        onProjectChange={(projectId) => {
          onPatch({ projectId });
        }}
        onProviderChange={(provider) => {
          onPatch({ provider });
        }}
        onNameChange={(name) => {
          onPatch({ name });
        }}
      />
      <WebhookDefaultsFields
        defaultPriority={values.defaultPriority}
        defaultLabelsInput={values.defaultLabelsInput}
        isSubmitting={isSubmitting}
        onPriorityChange={(defaultPriority) => {
          onPatch({ defaultPriority });
        }}
        onLabelsChange={(defaultLabelsInput) => {
          onPatch({ defaultLabelsInput });
        }}
      />
    </>
  );
}

export function WebhookModalFormBody(props: FormBodyProps) {
  const { values, projects, isEditing, isSubmitting, onPatch, onClose, onSubmit } = props;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <WebhookTargetAndDefaults
        values={values}
        projects={projects}
        isEditing={isEditing}
        isSubmitting={isSubmitting}
        onPatch={onPatch}
      />
      <WebhookMappingFieldset
        titlePath={values.titlePath}
        descriptionPath={values.descriptionPath}
        priorityPath={values.priorityPath}
        labelsPath={values.labelsPath}
        isSubmitting={isSubmitting}
        onTitleChange={(titlePath) => {
          onPatch({ titlePath });
        }}
        onDescriptionChange={(descriptionPath) => {
          onPatch({ descriptionPath });
        }}
        onPriorityChange={(priorityPath) => {
          onPatch({ priorityPath });
        }}
        onLabelsChange={(labelsPath) => {
          onPatch({ labelsPath });
        }}
      />
      <WebhookEnabledCheckbox
        enabled={values.enabled}
        isSubmitting={isSubmitting}
        onToggleEnabled={(enabled) => {
          onPatch({ enabled });
        }}
      />
      <WebhookModalFooterActions
        isEditing={isEditing}
        isSubmitting={isSubmitting}
        hasProjects={projects.length > 0}
        onClose={onClose}
      />
    </form>
  );
}
