import { useEffect, useState, type SyntheticEvent } from "react";
import { Bot, RotateCcw } from "lucide-react";
import { ROLE_AUTONOMY_LEVELS, type OrgRoleView, type RoleAutonomy, type RoleFieldChange } from "@bitig/core";
import { fetchOrgRoles, runOrgRoleAction, updateOrgRole, type OrgRoleAction } from "../../../services/org-roles";
import { draftError, draftFromRole, formatList, patchFromDraft, type RoleDraft } from "./role-draft";

interface RolesSectionProps {
  readonly orgSlug: string;
  /** Members read roles; only owners edit, merge, ignore or reset them. */
  readonly canEdit: boolean;
}

/**
 * Organisation roles (BIT-229): every global template with this organisation's overrides. A role
 * shows "update available" when its template has a newer version, with the upstream field changes.
 */
export function RolesSection({ orgSlug, canEdit }: RolesSectionProps) {
  const [roles, setRoles] = useState<OrgRoleView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchOrgRoles(orgSlug, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setRoles(loaded.roles);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load roles");
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug]);

  function replaceRole(updated: OrgRoleView) {
    setRoles((current) => current?.map((role) => (role.slug === updated.slug ? updated : role)) ?? null);
  }

  async function perform(action: () => Promise<OrgRoleView>, success: string) {
    setError(null);
    setMessage(null);
    try {
      replaceRole(await action());
      setMessage(success);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update role");
    }
  }

  return (
    <section aria-labelledby="org-roles-heading" className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 id="org-roles-heading" className="m-0 mb-1 flex items-center gap-2 font-display text-base font-bold text-ink">
        <Bot size={16} aria-hidden="true" className="text-accent-ink" />
        Roles
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Agent roles built from the global templates. Your edits are stored as overrides, so a field you did not change
        keeps following the template.
      </p>
      {error && (
        <p role="alert" className="m-0 mb-3 text-xs text-danger">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="m-0 mb-3 text-xs text-ink-3">
          {message}
        </p>
      )}
      {roles === null && !error && <p className="m-0 text-xs text-ink-3">Loading roles…</p>}
      <ul className="m-0 flex list-none flex-col gap-4 p-0">
        {roles?.map((role) => (
          <li key={role.slug}>
            <RoleCard
              key={`${role.slug}:${String(role.forkedFromVersion)}:${String(role.customized)}`}
              role={role}
              orgSlug={orgSlug}
              canEdit={canEdit}
              onSaved={(updated) => {
                replaceRole(updated);
                setMessage(`${updated.content.name} saved.`);
              }}
              onAction={(action) =>
                perform(
                  () => runOrgRoleAction(orgSlug, role.slug, action).then((response) => response.role),
                  actionMessage(action),
                )
              }
              onError={setError}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function actionMessage(action: OrgRoleAction): string {
  switch (action) {
    case "merge":
      return "Update merged. Your overrides were kept.";
    case "ignore":
      return "Update ignored until the next template version.";
    case "reset":
      return "Role reset to the template.";
  }
}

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

function RoleCard({ role, orgSlug, canEdit, onSaved, onAction, onError }: RoleCardProps) {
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

  const inputClass = "w-full rounded-md border border-rule bg-paper px-2 py-1 text-sm text-ink disabled:opacity-60";

  return (
    <article className="rounded-md border border-rule p-4" aria-labelledby={`role-${role.slug}`}>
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

      {role.updateAvailable && (
        <div className="mb-3 rounded-md bg-paper-2 p-3 text-xs text-ink-2">
          {role.updateChanges.length === 0 && (
            <p className="m-0">The template changed fields this role does not use.</p>
          )}
          <ul className="m-0 list-none p-0">
            {role.updateChanges.map((change) => (
              <li key={change.field} className="mb-1">
                <strong>{change.field}</strong>: {changeDescription(change)}
              </li>
            ))}
          </ul>
          {canEdit && (
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                className="rounded-md border border-rule px-2 py-1 text-xs"
                onClick={() => {
                  void onAction("merge");
                }}
              >
                Merge update
              </button>
              <button
                type="button"
                className="rounded-md border border-rule px-2 py-1 text-xs"
                onClick={() => {
                  void onAction("ignore");
                }}
              >
                Ignore
              </button>
              <button
                type="button"
                className="rounded-md border border-rule px-2 py-1 text-xs"
                onClick={() => {
                  void onAction("reset");
                }}
              >
                Reset to template
              </button>
            </div>
          )}
        </div>
      )}

      <form
        onSubmit={(event) => void handleSave(event)}
        className="grid gap-3 md:grid-cols-2"
        aria-label={`${role.content.name} settings`}
      >
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Name
          <input
            className={inputClass}
            value={draft.name}
            disabled={!canEdit}
            onChange={(e) => {
              setField("name", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Default run level
          <input
            className={inputClass}
            value={draft.defaultRunProfile}
            disabled={!canEdit}
            onChange={(e) => {
              setField("defaultRunProfile", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2 md:col-span-2">
          Description
          <input
            className={inputClass}
            value={draft.description}
            disabled={!canEdit}
            onChange={(e) => {
              setField("description", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2 md:col-span-2">
          System prompt
          <textarea
            className={inputClass}
            rows={4}
            value={draft.systemPrompt}
            disabled={!canEdit}
            onChange={(e) => {
              setField("systemPrompt", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Capabilities (comma-separated)
          <input
            className={inputClass}
            value={draft.capabilities}
            disabled={!canEdit}
            onChange={(e) => {
              setField("capabilities", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Tool allowlist (comma-separated)
          <input
            className={inputClass}
            value={draft.toolAllowlist}
            disabled={!canEdit}
            onChange={(e) => {
              setField("toolAllowlist", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Handoff targets (comma-separated slugs)
          <input
            className={inputClass}
            value={draft.handoffTargets}
            disabled={!canEdit}
            onChange={(e) => {
              setField("handoffTargets", e.target.value);
            }}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Autonomy
          <select
            className={inputClass}
            value={draft.autonomy}
            disabled={!canEdit}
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
        <label className="flex flex-col gap-1 text-xs text-ink-2">
          Token budget (empty for none)
          <input
            className={inputClass}
            inputMode="numeric"
            value={draft.budgetTokens}
            disabled={!canEdit}
            onChange={(e) => {
              setField("budgetTokens", e.target.value);
            }}
          />
        </label>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 md:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-bold text-paper disabled:opacity-60"
            >
              {saving ? "Saving…" : "Save role"}
            </button>
            {role.customized && (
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
        )}
      </form>
    </article>
  );
}
