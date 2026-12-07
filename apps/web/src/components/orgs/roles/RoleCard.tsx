import { useState, type SyntheticEvent } from "react";
import { RotateCcw } from "lucide-react";
import { ROLE_AUTONOMY_LEVELS, type OrgRoleView, type RoleAutonomy, type RoleFieldChange } from "@bitig/core";
import { updateOrgRole, type OrgRoleAction } from "../../../services/org-roles";
import { draftError, draftFromRole, formatList, patchFromDraft, type RoleDraft } from "./role-draft";

const INPUT_CLASS = "w-full rounded-md border border-rule bg-paper px-2 py-1 text-sm text-ink disabled:opacity-60";

function changeDescription(change: RoleFieldChange): string {
  const upstream = Array.isArray(change.to) ? formatList(change.to) : change.to;
  return change.overridden
    ? `Your value is kept. The template now says: ${upstream}`
    : `Already applied: this field follows the template.`;
}

interface RoleCardProps {
  readonly role: OrgRoleView;
  readonly orgSlug: string;
  readonly canEdit: boolean;
  readonly onSaved: (role: OrgRoleView) => void;
  readonly onAction: (action: OrgRoleAction) => Promise<void>;
  readonly onError: (message: string) => void;
}

interface RoleFieldsProps {
  readonly draft: RoleDraft;
  readonly disabled: boolean;
  readonly setField: <Key extends keyof RoleDraft>(key: Key, value: RoleDraft[Key]) => void;
}

interface TextFieldProps extends RoleFieldsProps {
  readonly field: Exclude<keyof RoleDraft, "autonomy">;
  readonly label: string;
  readonly wide?: boolean;
}

function TextField({ draft, disabled, setField, field, label, wide }: TextFieldProps) {
  return (
    <label className={`flex flex-col gap-1 text-xs text-ink-2${wide ? " md:col-span-2" : ""}`}>
      {label}
      <input
        className={INPUT_CLASS}
        inputMode={field === "budgetTokens" ? "numeric" : undefined}
        value={draft[field]}
        disabled={disabled}
        onChange={(e) => {
          setField(field, e.target.value);
        }}
      />
    </label>
  );
}

function IdentityFields(props: RoleFieldsProps) {
  const { draft, disabled, setField } = props;
  return (
    <>
      <TextField {...props} field="name" label="Name" />
      <TextField {...props} field="defaultRunProfile" label="Default run level" />
      <TextField {...props} field="description" label="Description" wide />
      <label className="flex flex-col gap-1 text-xs text-ink-2 md:col-span-2">
        System prompt
        <textarea
          className={INPUT_CLASS}
          rows={4}
          value={draft.systemPrompt}
          disabled={disabled}
          onChange={(e) => {
            setField("systemPrompt", e.target.value);
          }}
        />
      </label>
    </>
  );
}

function PolicyFields(props: RoleFieldsProps) {
  const { draft, disabled, setField } = props;
  return (
    <>
      <TextField {...props} field="capabilities" label="Capabilities (comma-separated)" />
      <TextField {...props} field="toolAllowlist" label="Tool allowlist (comma-separated)" />
      <TextField {...props} field="handoffTargets" label="Handoff targets (comma-separated slugs)" />
      <label className="flex flex-col gap-1 text-xs text-ink-2">
        Autonomy
        <select
          className={INPUT_CLASS}
          value={draft.autonomy}
          disabled={disabled}
          onChange={(e) => {
            setField("autonomy", e.target.value as RoleAutonomy);
          }}
        >
          {ROLE_AUTONOMY_LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>
      <TextField {...props} field="budgetTokens" label="Token budget (empty for none)" />
    </>
  );
}

function RoleCardHeader({ role }: Pick<RoleCardProps, "role">) {
  return (
    <header className="mb-2 flex flex-wrap items-center gap-2">
      <h3 id={`role-${role.slug}`} className="m-0 font-display text-sm font-bold text-ink">
        {role.content.name}
      </h3>
      <span className="text-xs text-ink-3">template v{role.templateVersion}</span>
      {role.customized && <span className="rounded-sm bg-paper-2 px-1.5 text-xs text-ink-2">customised</span>}
      {role.updateAvailable && (
        <span className="rounded-sm bg-paper-2 px-1.5 text-xs text-accent-ink">
          update available (v{role.forkedFromVersion} → v{role.templateVersion})
        </span>
      )}
    </header>
  );
}

function RoleUpdateNotice({ role, canEdit, onAction }: Pick<RoleCardProps, "role" | "canEdit" | "onAction">) {
  const actions: readonly (readonly [OrgRoleAction, string])[] = [
    ["merge", "Merge update"],
    ["ignore", "Ignore"],
    ["reset", "Reset to template"],
  ];
  return (
    <div className="mb-3 rounded-md bg-paper-2 p-3 text-xs text-ink-2">
      {role.updateChanges.length === 0 && <p className="m-0">The template changed fields this role does not use.</p>}
      <ul className="m-0 list-none p-0">
        {role.updateChanges.map((change) => (
          <li key={change.field} className="mb-1">
            <strong>{change.field}</strong>: {changeDescription(change)}
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="mt-2 flex gap-2">
          {actions.map(([action, label]) => (
            <button
              key={action}
              type="button"
              className="rounded-md border border-rule px-2 py-1 text-xs"
              onClick={() => {
                void onAction(action);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function RoleCardButtons({
  customized,
  saving,
  onAction,
}: {
  readonly customized: boolean;
  readonly saving: boolean;
  readonly onAction: RoleCardProps["onAction"];
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 md:col-span-2">
      <button
        type="submit"
        disabled={saving}
        className="rounded-md bg-accent px-3 py-1.5 text-xs font-bold text-paper disabled:opacity-60"
      >
        {saving ? "Saving…" : "Save role"}
      </button>
      {customized && (
        <button
          type="button"
          className="inline-flex items-center gap-1 rounded-md border border-rule px-2 py-1 text-xs"
          onClick={() => {
            void onAction("reset");
          }}
        >
          <RotateCcw size={12} aria-hidden="true" /> Reset to template
        </button>
      )}
    </div>
  );
}

export function RoleCard({ role, orgSlug, canEdit, onSaved, onAction, onError }: RoleCardProps) {
  const [draft, setDraft] = useState<RoleDraft>(() => draftFromRole(role));
  const [saving, setSaving] = useState(false);

  function setField<Key extends keyof RoleDraft>(key: Key, value: RoleDraft[Key]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function handleSave(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canEdit) return;
    const invalid = draftError(draft);
    if (invalid) {
      onError(invalid);
      return;
    }
    const patch = patchFromDraft(draft, role);
    if (!patch) return;
    setSaving(true);
    try {
      const response = await updateOrgRole(orgSlug, role.slug, patch);
      onSaved(response.role);
    } catch (err) {
      onError(err instanceof Error ? err.message : "Could not save role");
    } finally {
      setSaving(false);
    }
  }

  const fields = { draft, setField, disabled: !canEdit };
  return (
    <article className="rounded-md border border-rule p-4" aria-labelledby={`role-${role.slug}`}>
      <RoleCardHeader role={role} />
      {role.updateAvailable && <RoleUpdateNotice role={role} canEdit={canEdit} onAction={onAction} />}
      <form
        onSubmit={(event) => void handleSave(event)}
        className="grid gap-3 md:grid-cols-2"
        aria-label={`${role.content.name} settings`}
      >
        <IdentityFields {...fields} />
        <PolicyFields {...fields} />
        {canEdit && <RoleCardButtons customized={role.customized} saving={saving} onAction={onAction} />}
      </form>
    </article>
  );
}
