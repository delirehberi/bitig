import { useState, type SyntheticEvent } from "react";
import { X } from "lucide-react";
import {
  PROJECT_KINDS,
  PROJECT_NAME_MAX,
  type ProjectKind,
  type ProjectProposal,
  type ProjectProposalTask,
} from "@bitig/core";

const KIND_LABELS: Readonly<Record<ProjectKind, string>> = {
  paid: "Paid",
  hobby: "Hobby",
  open_source: "Open source",
  personal: "Personal",
  internal: "Internal",
};

const FIELD_CLASSES =
  "w-full rounded-md border border-rule bg-paper px-2.5 py-1.5 text-sm text-ink focus-visible:outline-focus disabled:opacity-50";
const LABEL_CLASSES = "text-2xs font-semibold uppercase tracking-wider text-ink-3";

interface DraftIdentityFieldsProps {
  readonly name: string;
  readonly onNameChange: (value: string) => void;
  readonly projectKey: string;
  readonly onKeyChange: (value: string) => void;
  readonly kind: ProjectKind;
  readonly onKindChange: (value: ProjectKind) => void;
  readonly isBusy: boolean;
}

function DraftKindSelect({
  kind,
  onKindChange,
  isBusy,
}: {
  readonly kind: ProjectKind;
  readonly onKindChange: (value: ProjectKind) => void;
  readonly isBusy: boolean;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="draft-project-kind" className={LABEL_CLASSES}>
        Kind
      </label>
      <select
        id="draft-project-kind"
        value={kind}
        disabled={isBusy}
        onChange={(event) => {
          onKindChange(event.target.value as ProjectKind);
        }}
        className={FIELD_CLASSES}
      >
        {PROJECT_KINDS.map((option) => (
          <option key={option} value={option}>
            {KIND_LABELS[option]}
          </option>
        ))}
      </select>
    </div>
  );
}

function DraftIdentityFields(props: DraftIdentityFieldsProps) {
  return (
    <div className="grid gap-3 sm:grid-cols-[1fr_8rem_10rem]">
      <div className="flex flex-col gap-1">
        <label htmlFor="draft-project-name" className={LABEL_CLASSES}>
          Name
        </label>
        <input
          id="draft-project-name"
          value={props.name}
          maxLength={PROJECT_NAME_MAX}
          required
          disabled={props.isBusy}
          onChange={(event) => {
            props.onNameChange(event.target.value);
          }}
          className={FIELD_CLASSES}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="draft-project-key" className={LABEL_CLASSES}>
          Key
        </label>
        <input
          id="draft-project-key"
          value={props.projectKey}
          disabled={props.isBusy}
          placeholder="Auto"
          onChange={(event) => {
            props.onKeyChange(event.target.value);
          }}
          className={`${FIELD_CLASSES} font-mono uppercase`}
        />
      </div>
      <DraftKindSelect kind={props.kind} onKindChange={props.onKindChange} isBusy={props.isBusy} />
    </div>
  );
}

interface DraftTasksFieldsetProps {
  readonly tasks: readonly ProjectProposalTask[];
  readonly isBusy: boolean;
  readonly onRename: (index: number, title: string) => void;
  readonly onRemove: (index: number) => void;
}

function DraftTasksFieldset({ tasks, isBusy, onRename, onRemove }: DraftTasksFieldsetProps) {
  return (
    <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
      <legend className={LABEL_CLASSES}>First tasks (they wait for your approval)</legend>
      {tasks.length === 0 ? (
        <p className="m-0 text-xs text-ink-3">No tasks drafted. You can add them in the project.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {tasks.map((task, index) => (
            <li key={index} className="flex items-center gap-1.5">
              <input
                aria-label={`Task ${String(index + 1)} title`}
                value={task.title}
                disabled={isBusy}
                onChange={(event) => {
                  onRename(index, event.target.value);
                }}
                className={FIELD_CLASSES}
              />
              <button
                type="button"
                aria-label={`Remove task ${String(index + 1)}`}
                disabled={isBusy}
                onClick={() => {
                  onRemove(index);
                }}
                className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-3 hover:bg-paper-3 hover:text-ink disabled:opacity-50"
              >
                <X size={14} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

function DraftFormButtons({
  isBusy,
  canSubmit,
  onRedraft,
}: {
  readonly isBusy: boolean;
  readonly canSubmit: boolean;
  readonly onRedraft: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="submit"
        disabled={isBusy || !canSubmit}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper hover:bg-accent-ink disabled:opacity-50"
      >
        Create project
      </button>
      <button
        type="button"
        onClick={onRedraft}
        disabled={isBusy}
        className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        Draft again
      </button>
    </div>
  );
}

function DraftDescriptionField({
  description,
  isBusy,
  onChange,
}: {
  readonly description: string;
  readonly isBusy: boolean;
  readonly onChange: (value: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="draft-project-description" className={LABEL_CLASSES}>
        Description
      </label>
      <textarea
        id="draft-project-description"
        value={description}
        rows={3}
        disabled={isBusy}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className={FIELD_CLASSES}
      />
    </div>
  );
}

interface ProjectDraftFormProps {
  readonly proposal: ProjectProposal;
  readonly isBusy: boolean;
  readonly onSubmit: (proposal: ProjectProposal) => void;
  readonly onRedraft: () => void;
}

/** The agent's project draft, editable before a person confirms it (#BIT-277). */
export function ProjectDraftForm({ proposal, isBusy, onSubmit, onRedraft }: ProjectDraftFormProps) {
  const [name, setName] = useState(proposal.name);
  const [key, setKey] = useState(proposal.key ?? "");
  const [kind, setKind] = useState<ProjectKind>(proposal.kind);
  const [description, setDescription] = useState(proposal.description);
  const [tasks, setTasks] = useState<readonly ProjectProposalTask[]>(proposal.tasks);

  function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedKey = key.trim();
    onSubmit({
      name: name.trim(),
      kind,
      description: description.trim(),
      tasks: tasks.filter((task) => task.title.trim() !== ""),
      ...(trimmedKey !== "" ? { key: trimmedKey } : {}),
    });
  }

  return (
    <form onSubmit={submit} aria-label="Create project from this conversation" className="flex flex-col gap-3">
      <DraftIdentityFields
        name={name}
        onNameChange={setName}
        projectKey={key}
        onKeyChange={setKey}
        kind={kind}
        onKindChange={setKind}
        isBusy={isBusy}
      />
      <DraftDescriptionField description={description} isBusy={isBusy} onChange={setDescription} />
      <DraftTasksFieldset
        tasks={tasks}
        isBusy={isBusy}
        onRename={(index, title) => {
          setTasks((cur) => cur.map((task, pos) => (pos === index ? { ...task, title } : task)));
        }}
        onRemove={(index) => {
          setTasks((cur) => cur.filter((_, pos) => pos !== index));
        }}
      />
      <DraftFormButtons isBusy={isBusy} canSubmit={name.trim() !== ""} onRedraft={onRedraft} />
    </form>
  );
}
