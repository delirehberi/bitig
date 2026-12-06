import { useEffect, useState, type ReactNode } from "react";
import { fetchOrgRoles } from "../services/org-roles";
import { RoleOptionsContext, type RoleOption } from "./task-roles";

interface LoadedRoles {
  readonly orgSlug: string;
  readonly roles: readonly RoleOption[];
}

interface RoleOptionsProviderProps {
  /** Organisation slug whose roles to load; undefined (local mode) skips the request. */
  readonly orgSlug: string | undefined;
  readonly children: ReactNode;
}

/** Loads the organisation's roles once, so task cards and detail views share one request (#BIT-231). */
export function RoleOptionsProvider({ orgSlug, children }: RoleOptionsProviderProps) {
  const [loaded, setLoaded] = useState<LoadedRoles | null>(null);

  useEffect(() => {
    if (!orgSlug) return;
    const controller = new AbortController();
    fetchOrgRoles(orgSlug, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setLoaded({
          orgSlug,
          roles: response.roles.map((role) => ({ templateId: role.templateId, name: role.content.name })),
        });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        // Role pickers are an extra: a failure only leaves them without options.
        console.warn("Could not load roles", err);
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug]);

  // Roles loaded for another organisation are never shown after a switch.
  const roles = loaded && loaded.orgSlug === orgSlug ? loaded.roles : [];
  return <RoleOptionsContext.Provider value={roles}>{children}</RoleOptionsContext.Provider>;
}
