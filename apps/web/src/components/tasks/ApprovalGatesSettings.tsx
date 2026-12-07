import { ShieldCheck } from "lucide-react";
import { APPROVAL_GATES, APPROVAL_GATE_LABELS, type ApprovalGate, type ApprovalGateSettings } from "@bitig/core";
import { useApprovalGates, type ApprovalGatesScope } from "../../hooks/useApprovalGates";

const FOLLOW_PROJECT = "project";
const ASK = "ask";
const DONT_ASK = "skip";

function withGate(
  settings: ApprovalGateSettings,
  gate: ApprovalGate,
  value: boolean | undefined,
): ApprovalGateSettings {
  const next: ApprovalGateSettings = {};
  for (const key of APPROVAL_GATES) {
    const kept = key === gate ? value : settings[key];
    if (kept !== undefined) next[key] = kept;
  }
  return next;
}

function overrideValue(choice: string): boolean | undefined {
  if (choice === ASK) return true;
  if (choice === DONT_ASK) return false;
  return undefined;
}

interface ProjectGateRowProps {
  readonly inputId: string;
  readonly gate: ApprovalGate;
  readonly checked: boolean;
  readonly onChange: (checked: boolean) => void;
}

function ProjectGateRow({ inputId, gate, checked, onChange }: ProjectGateRowProps) {
  return (
    <label htmlFor={inputId} className="flex items-center gap-2">
      <input
        id={inputId}
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onChange(event.target.checked);
        }}
      />
      {APPROVAL_GATE_LABELS[gate]}
    </label>
  );
}

interface TaskGateRowProps {
  readonly inputId: string;
  readonly gate: ApprovalGate;
  readonly own: boolean | undefined;
  readonly projectEnabled: boolean;
  readonly onChange: (override: boolean | undefined) => void;
}

function TaskGateRow({ inputId, gate, own, projectEnabled, onChange }: TaskGateRowProps) {
  const projectDefault = projectEnabled ? "ask" : "don't ask";
  const selectValue = own === undefined ? FOLLOW_PROJECT : own ? ASK : DONT_ASK;
  return (
    <label htmlFor={inputId} className="flex flex-col gap-0.5">
      <span>{APPROVAL_GATE_LABELS[gate]}</span>
      <select
        id={inputId}
        value={selectValue}
        onChange={(event) => {
          onChange(overrideValue(event.target.value));
        }}
        className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink disabled:opacity-50"
      >
        <option value={FOLLOW_PROJECT}>Project default ({projectDefault})</option>
        <option value={ASK}>Ask</option>
        <option value={DONT_ASK}>Don&apos;t ask</option>
      </select>
    </label>
  );
}

function ApprovalGateControl({
  gate,
  fieldId,
  scope,
  gates,
  update,
}: {
  readonly gate: ApprovalGate;
  readonly fieldId: string;
  readonly scope: ApprovalGatesScope;
  readonly gates: NonNullable<ReturnType<typeof useApprovalGates>["gates"]>;
  readonly update: (next: ApprovalGateSettings) => Promise<void>;
}) {
  const inputId = `${fieldId}-${gate}`;
  if (scope.kind === "project") {
    return (
      <ProjectGateRow
        inputId={inputId}
        gate={gate}
        checked={gates.project[gate] === true}
        onChange={(checked) => {
          void update(withGate(gates.project, gate, checked));
        }}
      />
    );
  }
  return (
    <TaskGateRow
      inputId={inputId}
      gate={gate}
      own={gates.task[gate]}
      projectEnabled={gates.project[gate] === true}
      onChange={(val) => {
        void update(withGate(gates.task, gate, val));
      }}
    />
  );
}

/**
 * Approval gates (#BIT-288): which risky actions an agent run asks a person about first. A project
 * turns each gate on or off; a task follows its project or overrides a gate.
 */
export function ApprovalGatesSettings({
  scope,
  className,
}: {
  readonly scope: ApprovalGatesScope;
  readonly className?: string;
}) {
  const { gates, saving, error, update } = useApprovalGates(scope);
  if (!gates) return null;
  const fieldId = `approval-gates-${scope.kind}-${scope.id}`;

  return (
    <div className={className}>
      <fieldset
        data-testid="approval-gates"
        disabled={saving}
        className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0 text-xs text-ink-2"
      >
        <legend className="mb-1 flex items-center gap-1.5 p-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          <ShieldCheck size={12} aria-hidden="true" />
          Approval gates
        </legend>
        {APPROVAL_GATES.map((gate) => (
          <ApprovalGateControl key={gate} gate={gate} fieldId={fieldId} scope={scope} gates={gates} update={update} />
        ))}
        {error && (
          <p role="alert" className="m-0 text-danger">
            {error}
          </p>
        )}
      </fieldset>
    </div>
  );
}
