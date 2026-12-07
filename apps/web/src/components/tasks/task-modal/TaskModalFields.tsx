import {
  TASK_PRIORITIES,
  TASK_STATUSES,
  type Project,
  type TaskPriority,
  type TaskStatus,
} from "@bitig/core";
import { PRIORITY_LABELS, STATUS_LABELS } from "./constants";
import type { TaskModalFormValues } from "./types";

export type UpdateTaskModalField = <K extends keyof TaskModalFormValues>(
  field: K,
  value: TaskModalFormValues[K],
) => void;

interface TaskProjectFieldProps {
  readonly projectId: string;
  readonly projects: Project[];
  readonly disabled: boolean;
  readonly onProjectChange: (nextProjectId: string) => void;
}

function TaskProjectField({
  projectId,
  projects,
  disabled,
  onProjectChange,
}: TaskProjectFieldProps) {
  return (
    <div>
      <label htmlFor="task-project" className="block text-xs font-semibold text-ink-2">
        Project <span className="text-danger">*</span>
      </label>
      <select
        id="task-project"
        required
        value={projectId}
        onChange={(e) => {
          onProjectChange(e.target.value);
        }}
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
        disabled={disabled}
      >
        {projects.length === 0 && <option value="">No projects available</option>}
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}

interface TaskProjectAndTitleFieldsProps {
  readonly values: TaskModalFormValues;
  readonly projects: Project[];
  readonly disabled: boolean;
  readonly onProjectChange: (nextProjectId: string) => void;
  readonly onChange: UpdateTaskModalField;
}

export function TaskProjectAndTitleFields({
  values,
  projects,
  disabled,
  onProjectChange,
  onChange,
}: TaskProjectAndTitleFieldsProps) {
  return (
    <>
      <TaskProjectField
        projectId={values.projectId}
        projects={projects}
        disabled={disabled}
        onProjectChange={onProjectChange}
      />
      <div>
        <label htmlFor="task-title" className="block text-xs font-semibold text-ink-2">
          Title <span className="text-danger">*</span>
        </label>
        <input
          id="task-title"
          type="text"
          required
          value={values.title}
          onChange={(e) => {
            onChange("title", e.target.value);
          }}
          placeholder="e.g. Write integration test suite"
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={disabled}
        />
      </div>
    </>
  );
}

function StatusSelectField({
  status,
  disabled,
  onChange,
}: {
  readonly status: TaskStatus;
  readonly disabled: boolean;
  readonly onChange: (next: TaskStatus) => void;
}) {
  return (
    <div>
      <label htmlFor="task-status" className="block text-xs font-semibold text-ink-2">
        Status
      </label>
      <select
        id="task-status"
        value={status}
        onChange={(e) => {
          onChange(e.target.value as TaskStatus);
        }}
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
        disabled={disabled}
      >
        {TASK_STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABELS[s]}
          </option>
        ))}
      </select>
    </div>
  );
}

function PrioritySelectField({
  priority,
  disabled,
  onChange,
}: {
  readonly priority: TaskPriority | "";
  readonly disabled: boolean;
  readonly onChange: (next: TaskPriority | "") => void;
}) {
  return (
    <div>
      <label htmlFor="task-priority" className="block text-xs font-semibold text-ink-2">
        Priority
      </label>
      <select
        id="task-priority"
        value={priority}
        onChange={(e) => {
          onChange(e.target.value as TaskPriority | "");
        }}
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
        disabled={disabled}
      >
        <option value="">None</option>
        {TASK_PRIORITIES.map((pr) => (
          <option key={pr} value={pr}>
            {PRIORITY_LABELS[pr]}
          </option>
        ))}
      </select>
    </div>
  );
}

interface TaskScheduleFieldsProps {
  readonly values: TaskModalFormValues;
  readonly disabled: boolean;
  readonly onChange: UpdateTaskModalField;
}

export function TaskScheduleFields({ values, disabled, onChange }: TaskScheduleFieldsProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <StatusSelectField
        status={values.status}
        disabled={disabled}
        onChange={(next) => {
          onChange("status", next);
        }}
      />
      <PrioritySelectField
        priority={values.priority}
        disabled={disabled}
        onChange={(next) => {
          onChange("priority", next);
        }}
      />
      <div>
        <label htmlFor="task-duedate" className="block text-xs font-semibold text-ink-2">
          Due Date
        </label>
        <input
          id="task-duedate"
          type="date"
          value={values.dueDate}
          onChange={(e) => {
            onChange("dueDate", e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus-visible:outline-focus"
          disabled={disabled}
        />
      </div>
    </div>
  );
}

function NeedsHumanField({
  value,
  disabled,
  onChange,
}: {
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (next: string) => void;
}) {
  return (
    <div>
      <label htmlFor="task-needs-human" className="block text-xs font-semibold text-ink-2">
        Needs a human{" "}
        <span className="text-xs font-normal text-ink-3">
          (what the task waits on a person for; clear it once answered)
        </span>
      </label>
      <textarea
        id="task-needs-human"
        rows={2}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        placeholder="e.g. Approve the database migration"
        className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
        disabled={disabled}
      />
    </div>
  );
}

interface TaskDetailTextFieldsProps {
  readonly values: TaskModalFormValues;
  readonly disabled: boolean;
  readonly onChange: UpdateTaskModalField;
}

export function TaskDetailTextFields({ values, disabled, onChange }: TaskDetailTextFieldsProps) {
  return (
    <>
      <div>
        <label htmlFor="task-labels" className="block text-xs font-semibold text-ink-2">
          Labels <span className="text-xs font-normal text-ink-3">(comma separated)</span>
        </label>
        <input
          id="task-labels"
          type="text"
          value={values.labelsInput}
          onChange={(e) => {
            onChange("labelsInput", e.target.value);
          }}
          placeholder="e.g. backend, mcp, docs"
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={disabled}
        />
      </div>

      <div>
        <label htmlFor="task-description" className="block text-xs font-semibold text-ink-2">
          Description
        </label>
        <textarea
          id="task-description"
          rows={4}
          value={values.description}
          onChange={(e) => {
            onChange("description", e.target.value);
          }}
          placeholder="Detailed description and notes"
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={disabled}
        />
      </div>

      <NeedsHumanField
        value={values.needsHuman}
        disabled={disabled}
        onChange={(next) => {
          onChange("needsHuman", next);
        }}
      />
    </>
  );
}
