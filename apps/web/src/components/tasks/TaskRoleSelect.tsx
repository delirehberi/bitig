import type { MouseEvent } from "react";
import type { RoleOption } from "../../domain/task-roles";

export interface TaskRoleSelectProps {
  /** The task's assigned role template, or `undefined` when unassigned. */
  readonly roleId: string | undefined;
  readonly roles: readonly RoleOption[];
  /** Called with the chosen role template, or `null` to unassign. */
  readonly onChange: (roleId: string | null) => unknown;
  readonly disabled?: boolean | undefined;
}

const NO_ROLE_VALUE = "";

/**
 * Picks the role a task is assigned to (#BIT-231). Used on kanban cards and in the detail views;
 * clicks stop at the control so a card does not open while a role is picked.
 */
export function TaskRoleSelect({ roleId, roles, onChange, disabled = false }: TaskRoleSelectProps) {
  const stopCardClick = (event: MouseEvent) => {
    event.stopPropagation();
  };
  return (
    <select
      aria-label="Role"
      value={roleId ?? NO_ROLE_VALUE}
      disabled={disabled}
      onClick={stopCardClick}
      onChange={(event) => {
        void onChange(event.target.value === NO_ROLE_VALUE ? null : event.target.value);
      }}
      className="max-w-[11rem] truncate rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-semibold text-ink-2 focus-visible:outline-focus disabled:opacity-60"
    >
      <option value={NO_ROLE_VALUE}>No role</option>
      {roles.map((role) => (
        <option key={role.templateId} value={role.templateId}>
          {role.name}
        </option>
      ))}
    </select>
  );
}
