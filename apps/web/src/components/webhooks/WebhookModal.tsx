import type { CreateWebhookInput, Project, TaskPriority, Webhook, WebhookMapping, WebhookProvider } from "@bitig/core";
import { Webhook as WebhookIcon, X } from "lucide-react";
import { useRef, useState, type SyntheticEvent } from "react";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { WebhookDefaultsFields, WebhookMappingFieldset, WebhookTargetFields } from "./WebhookModalFields";

interface WebhookModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (input: CreateWebhookInput) => Promise<void>;
  readonly webhook?: Webhook | null | undefined;
  readonly projects: Project[];
  readonly defaultProjectId?: string | undefined;
}

const ICON_SIZE = 16;

interface WebhookFormValues {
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

function emptyFormValues(projectId: string): WebhookFormValues {
  return {
    projectId,
    name: "",
    provider: "generic",
    enabled: true,
    defaultPriority: "",
    defaultLabelsInput: "",
    titlePath: "",
    descriptionPath: "",
    priorityPath: "",
    labelsPath: "",
  };
}

function mappingFieldValues(mapping: WebhookMapping | undefined) {
  if (!mapping) {
    return { titlePath: "", descriptionPath: "", priorityPath: "", labelsPath: "" };
  }
  return {
    titlePath: mapping.title ?? "",
    descriptionPath: mapping.description ?? "",
    priorityPath: mapping.priority ?? "",
    labelsPath: mapping.labels ?? "",
  };
}

function initialFormValues(
  webhook: Webhook | null | undefined,
  projects: readonly Project[],
  defaultProjectId: string | undefined,
): WebhookFormValues {
  if (!webhook) {
    const fallbackProject = defaultProjectId ?? (projects[0] ? projects[0].id : "");
    return emptyFormValues(fallbackProject);
  }
  return {
    projectId: webhook.projectId,
    name: webhook.name,
    provider: webhook.provider,
    enabled: webhook.enabled,
    defaultPriority: webhook.defaultPriority ?? "",
    defaultLabelsInput: webhook.defaultLabels ? webhook.defaultLabels.join(", ") : "",
    ...mappingFieldValues(webhook.mapping),
  };
}

function buildWebhookMapping(values: WebhookFormValues): WebhookMapping | undefined {
  const entries: [keyof WebhookMapping, string][] = [];
  if (values.titlePath.trim()) entries.push(["title", values.titlePath.trim()]);
  if (values.descriptionPath.trim()) entries.push(["description", values.descriptionPath.trim()]);
  if (values.priorityPath.trim()) entries.push(["priority", values.priorityPath.trim()]);
  if (values.labelsPath.trim()) entries.push(["labels", values.labelsPath.trim()]);
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

function buildWebhookPayload(values: WebhookFormValues): CreateWebhookInput | { readonly error: string } {
  if (!values.name.trim()) return { error: "Webhook name is required" };
  if (!values.projectId) return { error: "Please select a project" };
  const defaultLabels = values.defaultLabelsInput
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);
  const mapping = buildWebhookMapping(values);
  return {
    projectId: values.projectId,
    name: values.name.trim(),
    provider: values.provider,
    enabled: values.enabled,
    ...(values.defaultPriority ? { defaultPriority: values.defaultPriority } : {}),
    ...(defaultLabels.length > 0 ? { defaultLabels } : {}),
    ...(mapping ? { mapping } : {}),
  };
}

function WebhookModalHeader({ isEditing, onClose }: { readonly isEditing: boolean; readonly onClose: () => void }) {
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
          <WebhookIcon size={18} />
        </div>
        <div>
          <h2 id="webhook-modal-title" className="m-0 font-display text-lg font-bold text-ink">
            {isEditing ? "Edit Webhook" : "New Webhook"}
          </h2>
          <p className="m-0 text-xs text-ink-3">Create tasks automatically from external services</p>
        </div>
      </div>
    </>
  );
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

function WebhookModalFormBody({
  values,
  projects,
  isEditing,
  isSubmitting,
  onPatch,
  onClose,
  onSubmit,
}: FormBodyProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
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
      <div className="flex items-center gap-2">
        <input
          id="webhook-enabled"
          type="checkbox"
          checked={values.enabled}
          onChange={(e) => {
            onPatch({ enabled: e.target.checked });
          }}
          className="rounded border-rule text-accent focus-visible:outline-focus"
          disabled={isSubmitting}
        />
        <label htmlFor="webhook-enabled" className="text-xs font-semibold text-ink-2">
          Enabled <span className="font-normal text-ink-3">(accept incoming webhook deliveries)</span>
        </label>
      </div>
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
          disabled={isSubmitting || projects.length === 0}
          className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {isSubmitting ? "Saving…" : isEditing ? "Save Changes" : "Create Webhook"}
        </button>
      </div>
    </form>
  );
}

export function WebhookModal({ isOpen, onClose, onSubmit, webhook, projects, defaultProjectId }: WebhookModalProps) {
  const [values, setValues] = useState<WebhookFormValues>(() => initialFormValues(webhook, projects, defaultProjectId));
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, isOpen);

  if (!isOpen) return null;
  const isEditing = Boolean(webhook);

  async function handleSubmit(e: SyntheticEvent<HTMLFormElement>) {
    e.preventDefault();
    const built = buildWebhookPayload(values);
    if ("error" in built) {
      setError(built.error);
      return;
    }
    setIsSubmitting(true);
    setError(null);
    try {
      await onSubmit(built);
      onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save webhook");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="webhook-modal-title"
      className="fixed inset-0 z-modal flex items-center justify-center bg-ink/40 p-4 backdrop-blur-xs"
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        className="relative max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-rule bg-paper p-6 shadow-lg outline-none"
      >
        <WebhookModalHeader isEditing={isEditing} onClose={onClose} />
        {error && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
          >
            {error}
          </div>
        )}
        <WebhookModalFormBody
          values={values}
          projects={projects}
          isEditing={isEditing}
          isSubmitting={isSubmitting}
          onPatch={(patch) => {
            setValues((prev) => ({ ...prev, ...patch }));
          }}
          onClose={onClose}
          onSubmit={(e) => void handleSubmit(e)}
        />
      </div>
    </div>
  );
}
