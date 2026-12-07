import {
  PROJECT_KINDS,
  RUN_NOTIFICATION_LEVELS,
  RUN_NOTIFICATION_LEVEL_DESCRIPTIONS,
  RUN_NOTIFICATION_LEVEL_LABELS,
  deriveProjectKey,
  type ProjectKind,
  type RunNotificationLevel,
} from "@bitig/core";
import type { ResourceDraft } from "./resource-drafts";
import { ResourcesEditor } from "./Resources";

const KIND_LABELS: Record<ProjectKind, string> = {
  hobby: "Hobby",
  paid: "Paid",
  open_source: "Open Source",
  personal: "Personal",
  internal: "Internal",
};

function resolveKeyHintText(isEditing: boolean, existingKey: string | undefined): string {
  if (!isEditing) {
    return "Tasks are named KEY-1, KEY-2\u2026 Leave empty to use the first letters of the name.";
  }
  if (existingKey) {
    return `Tasks are named ${existingKey}-1, ${existingKey}-2\u2026 Changing the key renames them all.`;
  }
  return "No key yet. The ticket-code backfill gives this project a key and numbers its tasks.";
}

function ProjectNameField({
  name,
  isSubmitting,
  onNameChange,
}: {
  readonly name: string;
  readonly isSubmitting: boolean;
  readonly onNameChange: (next: string) => void;
}) {
  return (
    <div>
      <label htmlFor="project-name" className="block text-xs font-semibold text-ink-2">
        Project Name <span className="text-danger">*</span>
      </label>
      <input
        id="project-name"
        type="text"
        required
        value={name}
        onChange={(e) => {
          onNameChange(e.target.value);
        }}
        placeholder="e.g. Website Redesign"
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        disabled={isSubmitting}
      />
    </div>
  );
}

function ProjectKeyField({
  name,
  projectKey,
  existingKey,
  isEditing,
  isSubmitting,
  onKeyChange,
}: {
  readonly name: string;
  readonly projectKey: string;
  readonly existingKey: string | undefined;
  readonly isEditing: boolean;
  readonly isSubmitting: boolean;
  readonly onKeyChange: (next: string) => void;
}) {
  return (
    <div>
      <label htmlFor="project-key" className="block text-xs font-semibold text-ink-2">
        Key
      </label>
      <input
        id="project-key"
        type="text"
        value={projectKey}
        onChange={(e) => {
          onKeyChange(e.target.value.toUpperCase());
        }}
        placeholder={name.trim() === "" ? "e.g. BIT" : deriveProjectKey(name, [])}
        maxLength={10}
        aria-describedby="project-key-hint"
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm uppercase text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        disabled={isSubmitting}
      />
      <p id="project-key-hint" className="m-0 mt-1 text-xs text-ink-3">
        {resolveKeyHintText(isEditing, existingKey)}
      </p>
    </div>
  );
}

function ProjectKindField({
  kind,
  isSubmitting,
  onKindChange,
}: {
  readonly kind: ProjectKind;
  readonly isSubmitting: boolean;
  readonly onKindChange: (next: ProjectKind) => void;
}) {
  return (
    <div>
      <label htmlFor="project-kind" className="block text-xs font-semibold text-ink-2">
        Kind
      </label>
      <select
        id="project-kind"
        value={kind}
        onChange={(e) => {
          onKindChange(e.target.value as ProjectKind);
        }}
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
        disabled={isSubmitting}
      >
        {PROJECT_KINDS.map((k) => (
          <option key={k} value={k}>
            {KIND_LABELS[k]}
          </option>
        ))}
      </select>
    </div>
  );
}

function ProjectNotificationField({
  runNotificationLevel,
  isSubmitting,
  onNotificationLevelChange,
}: {
  readonly runNotificationLevel: RunNotificationLevel;
  readonly isSubmitting: boolean;
  readonly onNotificationLevelChange: (next: RunNotificationLevel) => void;
}) {
  return (
    <div>
      <label htmlFor="project-run-notifications" className="block text-xs font-semibold text-ink-2">
        Default run notifications
      </label>
      <select
        id="project-run-notifications"
        value={runNotificationLevel}
        onChange={(e) => {
          onNotificationLevelChange(e.target.value as RunNotificationLevel);
        }}
        aria-describedby="project-run-notifications-hint"
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
        disabled={isSubmitting}
      >
        {RUN_NOTIFICATION_LEVELS.map((level) => (
          <option key={level} value={level}>
            {RUN_NOTIFICATION_LEVEL_LABELS[level]}
          </option>
        ))}
      </select>
      <p id="project-run-notifications-hint" className="m-0 mt-1 text-xs text-ink-3">
        {RUN_NOTIFICATION_LEVEL_DESCRIPTIONS[runNotificationLevel]} Individual tasks can override this.
      </p>
    </div>
  );
}

function ProjectDescriptionField({
  description,
  isSubmitting,
  onDescriptionChange,
}: {
  readonly description: string;
  readonly isSubmitting: boolean;
  readonly onDescriptionChange: (next: string) => void;
}) {
  return (
    <div>
      <label htmlFor="project-description" className="block text-xs font-semibold text-ink-2">
        Description
      </label>
      <textarea
        id="project-description"
        rows={3}
        value={description}
        onChange={(e) => {
          onDescriptionChange(e.target.value);
        }}
        placeholder="Brief description of the project goals"
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        disabled={isSubmitting}
      />
    </div>
  );
}

export interface ProjectCoreFieldsProps {
  readonly name: string;
  readonly projectKey: string;
  readonly existingKey: string | undefined;
  readonly kind: ProjectKind;
  readonly runNotificationLevel: RunNotificationLevel;
  readonly description: string;
  readonly isEditing: boolean;
  readonly isSubmitting: boolean;
  readonly onNameChange: (next: string) => void;
  readonly onKeyChange: (next: string) => void;
  readonly onKindChange: (next: ProjectKind) => void;
  readonly onNotificationLevelChange: (next: RunNotificationLevel) => void;
  readonly onDescriptionChange: (next: string) => void;
}

export function ProjectCoreFields(props: ProjectCoreFieldsProps) {
  return (
    <>
      <ProjectNameField
        name={props.name}
        isSubmitting={props.isSubmitting}
        onNameChange={props.onNameChange}
      />
      <ProjectKeyField
        name={props.name}
        projectKey={props.projectKey}
        existingKey={props.existingKey}
        isEditing={props.isEditing}
        isSubmitting={props.isSubmitting}
        onKeyChange={props.onKeyChange}
      />
      <ProjectKindField
        kind={props.kind}
        isSubmitting={props.isSubmitting}
        onKindChange={props.onKindChange}
      />
      <ProjectNotificationField
        runNotificationLevel={props.runNotificationLevel}
        isSubmitting={props.isSubmitting}
        onNotificationLevelChange={props.onNotificationLevelChange}
      />
      <ProjectDescriptionField
        description={props.description}
        isSubmitting={props.isSubmitting}
        onDescriptionChange={props.onDescriptionChange}
      />
    </>
  );
}

export function ProjectLinksFieldset({
  resources,
  isSubmitting,
  onResourcesChange,
}: {
  readonly resources: ResourceDraft[];
  readonly isSubmitting: boolean;
  readonly onResourcesChange: (next: ResourceDraft[]) => void;
}) {
  return (
    <fieldset className="m-0 border-0 p-0">
      <legend className="mb-1 block text-xs font-semibold text-ink-2">Links</legend>
      <ResourcesEditor items={resources} onChange={onResourcesChange} disabled={isSubmitting} />
    </fieldset>
  );
}
