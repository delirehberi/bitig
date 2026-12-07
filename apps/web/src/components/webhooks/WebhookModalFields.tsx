import { TASK_PRIORITIES, WEBHOOK_PROVIDERS, type Project, type TaskPriority, type WebhookProvider } from "@bitig/core";
import { WEBHOOK_PROVIDER_LABELS } from "./webhook-constants";

const PRIORITY_LABELS: Record<TaskPriority, string> = {
  trivial: "Trivial",
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

const PROVIDER_HINTS: Record<WebhookProvider, string> = {
  sentry: "Extracts issue.title, issue.culprit, and event.level from Sentry alert payloads.",
  jira: "Extracts issue.fields.summary, description, priority.name, and labels from Jira webhooks.",
  github: "Extracts issue/pull_request title, body, html_url, and labels from GitHub webhooks.",
  generic: "Accepts any JSON with title/summary/message, description/body, priority, and labels.",
};

interface TargetFieldsProps {
  readonly projects: readonly Project[];
  readonly projectId: string;
  readonly provider: WebhookProvider;
  readonly name: string;
  readonly isEditing: boolean;
  readonly isSubmitting: boolean;
  readonly onProjectChange: (v: string) => void;
  readonly onProviderChange: (v: WebhookProvider) => void;
  readonly onNameChange: (v: string) => void;
}

function WebhookProjectAndProviderSelects(props: Omit<TargetFieldsProps, "name" | "onNameChange">) {
  const { projects, projectId, provider, isEditing, isSubmitting, onProjectChange, onProviderChange } = props;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor="webhook-project" className="block text-xs font-semibold text-ink-2">
          Project <span className="text-danger">*</span>
        </label>
        <select
          id="webhook-project"
          required
          value={projectId}
          onChange={(e) => {
            onProjectChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
          disabled={isSubmitting || isEditing}
        >
          {projects.length === 0 && <option value="">No projects available</option>}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="webhook-provider" className="block text-xs font-semibold text-ink-2">
          Provider
        </label>
        <select
          id="webhook-provider"
          value={provider}
          onChange={(e) => {
            onProviderChange(e.target.value as WebhookProvider);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
          disabled={isSubmitting}
        >
          {WEBHOOK_PROVIDERS.map((p) => (
            <option key={p} value={p}>
              {WEBHOOK_PROVIDER_LABELS[p]}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

export function WebhookTargetFields(props: TargetFieldsProps) {
  const { name, provider, isSubmitting, onNameChange, ...selectProps } = props;
  return (
    <>
      <WebhookProjectAndProviderSelects {...selectProps} provider={provider} isSubmitting={isSubmitting} />
      <p className="m-0 -mt-2 text-xs text-ink-3">{PROVIDER_HINTS[provider]}</p>
      <div>
        <label htmlFor="webhook-name" className="block text-xs font-semibold text-ink-2">
          Webhook Name <span className="text-danger">*</span>
        </label>
        <input
          id="webhook-name"
          type="text"
          required
          value={name}
          onChange={(e) => {
            onNameChange(e.target.value);
          }}
          placeholder="e.g. Sentry Production Alerts"
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={isSubmitting}
        />
      </div>
    </>
  );
}

interface DefaultsFieldsProps {
  readonly defaultPriority: TaskPriority | "";
  readonly defaultLabelsInput: string;
  readonly isSubmitting: boolean;
  readonly onPriorityChange: (v: TaskPriority | "") => void;
  readonly onLabelsChange: (v: string) => void;
}

export function WebhookDefaultsFields(props: DefaultsFieldsProps) {
  const { defaultPriority, defaultLabelsInput, isSubmitting, onPriorityChange, onLabelsChange } = props;
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor="webhook-default-priority" className="block text-xs font-semibold text-ink-2">
          Default Priority
        </label>
        <select
          id="webhook-default-priority"
          value={defaultPriority}
          onChange={(e) => {
            onPriorityChange(e.target.value as TaskPriority | "");
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
          disabled={isSubmitting}
        >
          <option value="">From payload / None</option>
          {TASK_PRIORITIES.map((pr) => (
            <option key={pr} value={pr}>
              {PRIORITY_LABELS[pr]}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label htmlFor="webhook-default-labels" className="block text-xs font-semibold text-ink-2">
          Default Labels <span className="font-normal text-ink-3">(comma separated)</span>
        </label>
        <input
          id="webhook-default-labels"
          type="text"
          value={defaultLabelsInput}
          onChange={(e) => {
            onLabelsChange(e.target.value);
          }}
          placeholder="e.g. bug, sentry"
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={isSubmitting}
        />
      </div>
    </div>
  );
}

interface MappingFieldInputProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly placeholder: string;
  readonly disabled: boolean;
  readonly onChange: (v: string) => void;
}

function MappingFieldInput({ id, label, value, placeholder, disabled, onChange }: MappingFieldInputProps) {
  return (
    <div>
      <label htmlFor={id} className="block font-mono text-2xs font-semibold text-ink-2">
        {label}
      </label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        placeholder={placeholder}
        className="mt-1 w-full rounded-md border border-rule bg-paper px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        disabled={disabled}
      />
    </div>
  );
}

interface MappingFieldsetProps {
  readonly titlePath: string;
  readonly descriptionPath: string;
  readonly priorityPath: string;
  readonly labelsPath: string;
  readonly isSubmitting: boolean;
  readonly onTitleChange: (v: string) => void;
  readonly onDescriptionChange: (v: string) => void;
  readonly onPriorityChange: (v: string) => void;
  readonly onLabelsChange: (v: string) => void;
}

export function WebhookMappingFieldset(props: MappingFieldsetProps) {
  return (
    <fieldset className="m-0 rounded-md border border-rule bg-paper-2/50 p-3">
      <legend className="px-1 text-xs font-semibold text-ink-2">
        Field Mapping Overrides <span className="font-normal text-ink-3">(optional JSON dot-paths)</span>
      </legend>
      <p className="m-0 mb-3 text-2xs text-ink-3">
        Map incoming JSON fields to Bitig task fields (e.g. <code>issue.fields.summary</code> → <code>bitig.title</code>
        ). Overrides provider defaults when present.
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MappingFieldInput
          id="webhook-map-title"
          label="bitig.title"
          value={props.titlePath}
          placeholder="e.g. issue.fields.summary"
          disabled={props.isSubmitting}
          onChange={props.onTitleChange}
        />
        <MappingFieldInput
          id="webhook-map-description"
          label="bitig.description"
          value={props.descriptionPath}
          placeholder="e.g. issue.fields.description"
          disabled={props.isSubmitting}
          onChange={props.onDescriptionChange}
        />
        <MappingFieldInput
          id="webhook-map-priority"
          label="bitig.priority"
          value={props.priorityPath}
          placeholder="e.g. event.level"
          disabled={props.isSubmitting}
          onChange={props.onPriorityChange}
        />
        <MappingFieldInput
          id="webhook-map-labels"
          label="bitig.labels"
          value={props.labelsPath}
          placeholder="e.g. issue.fields.labels"
          disabled={props.isSubmitting}
          onChange={props.onLabelsChange}
        />
      </div>
    </fieldset>
  );
}
