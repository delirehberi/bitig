import type { CreateWebhookInput, Project, Webhook, WebhookMapping } from "@bitig/core";
import { Webhook as WebhookIcon, X } from "lucide-react";
import { useRef, useState, type SyntheticEvent } from "react";
import { useFocusTrap } from "../../hooks/useFocusTrap";
import { WebhookModalFormBody, type WebhookFormValues } from "./WebhookModalFormBody";

interface WebhookModalProps {
  readonly isOpen: boolean;
  readonly onClose: () => void;
  readonly onSubmit: (input: CreateWebhookInput) => Promise<void>;
  readonly webhook?: Webhook | null | undefined;
  readonly projects: Project[];
  readonly defaultProjectId?: string | undefined;
}

const ICON_SIZE = 16;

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

function useWebhookModalState(props: WebhookModalProps) {
  const [values, setValues] = useState<WebhookFormValues>(() =>
    initialFormValues(props.webhook, props.projects, props.defaultProjectId),
  );
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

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
      await props.onSubmit(built);
      props.onClose();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to save webhook");
    } finally {
      setIsSubmitting(false);
    }
  }

  return { values, setValues, error, isSubmitting, handleSubmit };
}

export function WebhookModal(props: WebhookModalProps) {
  const { isOpen, onClose, webhook, projects } = props;
  const form = useWebhookModalState(props);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, isOpen);

  if (!isOpen) return null;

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
        <WebhookModalHeader isEditing={Boolean(webhook)} onClose={onClose} />
        {form.error && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
          >
            {form.error}
          </div>
        )}
        <WebhookModalFormBody
          values={form.values}
          projects={projects}
          isEditing={Boolean(webhook)}
          isSubmitting={form.isSubmitting}
          onPatch={(patch) => {
            form.setValues((prev) => ({ ...prev, ...patch }));
          }}
          onClose={onClose}
          onSubmit={(e) => void form.handleSubmit(e)}
        />
      </div>
    </div>
  );
}
