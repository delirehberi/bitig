import { ShieldCheck } from "lucide-react";
import { APPROVAL_GATES, APPROVAL_GATE_LABELS, type ApprovalGate, type ApprovalGateSettings } from "@bitig/core";
import { useApprovalGates, type ApprovalGatesScope } from "../../hooks/useApprovalGates";

const FOLLOW_PROJECT = "project";
const ASK = "ask";
const DONT_ASK = "skip";

function withGate(settings: ApprovalGateSettings, gate: ApprovalGate, value: boolean | undefined): ApprovalGateSettings {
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

/**
 * Approval gates (#BIT-288): which risky actions an agent run asks a person about first. A project
 * turns each gate on or off; a task follows its project or overrides a gate.
 */
export function ApprovalGatesSettings({ scope, className }: { readonly scope: ApprovalGatesScope; readonly className?: string }) {
  const { gates, saving, error, update } = useApprovalGates(scope);
  if (!gates) return null;
  const fieldId = `approval-gates-${scope.kind}-${scope.id}`;

  return (
    <div className={className}>
      <fieldset data-testid="approval-gates" disabled={saving} className="m-0 flex min-w-0 flex-col gap-1.5 border-0 p-0 text-xs text-ink-2">
        <legend className="mb-1 flex items-center gap-1.5 p-0 text-2xs font-semibold uppercase tracking-wider text-ink-3">
          <ShieldCheck size={12} aria-hidden="true" />
          Approval gates
        </legend>
        {APPROVAL_GATES.map((gate) => {
          const inputId = `${fieldId}-${gate}`;
          if (scope.kind === "project") {
            return (
              <label key={gate} htmlFor={inputId} className="flex items-center gap-2">
                <input
                  id={inputId}
                  type="checkbox"
                  checked={gates.project[gate] === true}
                  onChange={(event) => {
                    void update(withGate(gates.project, gate, event.target.checked));
                  }}
                />
                {APPROVAL_GATE_LABELS[gate]}
              </label>
            );
          }
          const own = gates.task[gate];
          const projectDefault = gates.project[gate] === true ? "ask" : "don't ask";
          return (
            <label key={gate} htmlFor={inputId} className="flex flex-col gap-0.5">
              <span>{APPROVAL_GATE_LABELS[gate]}</span>
              <select
                id={inputId}
                value={own === undefined ? FOLLOW_PROJECT : own ? ASK : DONT_ASK}
                onChange={(event) => {
                  void update(withGate(gates.task, gate, overrideValue(event.target.value)));
                }}
                className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink disabled:opacity-50"
              >
                <option value={FOLLOW_PROJECT}>Project default ({projectDefault})</option>
                <option value={ASK}>Ask</option>
                <option value={DONT_ASK}>Don't ask</option>
              </select>
            </label>
          );
        })}
        {error && <p role="alert" className="m-0 text-danger">{error}</p>}
      </fieldset>
    </div>
  );
}
