import { useEffect, useState } from "react";
import { Bot } from "lucide-react";
import type { OrgRoleView } from "@bitig/core";
import { fetchOrgRoles, runOrgRoleAction, type OrgRoleAction } from "../../../services/org-roles";
import { RoleCard } from "./RoleCard";

interface RolesSectionProps {
  readonly orgSlug: string;
  /** Members read roles; only owners edit, merge, ignore or reset them. */
  readonly canEdit: boolean;
}

function useOrgRoles(orgSlug: string) {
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

  function showSaved(updated: OrgRoleView) {
    replaceRole(updated);
    setMessage(`${updated.content.name} saved.`);
  }

  return { roles, error, message, perform, showSaved, setError };
}

/**
 * Organisation roles (BIT-229): every global template with this organisation's overrides. A role
 * shows "update available" when its template has a newer version, with the upstream field changes.
 */
export function RolesSection({ orgSlug, canEdit }: RolesSectionProps) {
  const { roles, error, message, perform, showSaved, setError } = useOrgRoles(orgSlug);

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
              onSaved={showSaved}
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
