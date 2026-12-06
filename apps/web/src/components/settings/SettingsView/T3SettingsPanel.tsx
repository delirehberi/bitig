import type { OrganisationRole } from "@bitig/core";
import { useOptionalAuth } from "../../../auth/useAuth";
import { MemberHostsView } from "./MemberHostsView";
import { OwnerHostsView } from "./OwnerHostsView";
import type { SettingsViewProps } from "./types";
import { useT3Settings } from "./useT3Settings";

export function T3SettingsPanel({ mode, projects, role }: SettingsViewProps) {
  const auth = useOptionalAuth();
  const effectiveRole: OrganisationRole = role ?? auth?.currentRole ?? "owner";
  const isOwner = effectiveRole === "owner";
  const settings = useT3Settings(mode, isOwner);
  const activeProjects = projects.filter((project) => !project.archived);

  if (mode !== "cloudflare") {
    return (
      <div
        role="note"
        className="rounded-lg border border-rule bg-paper-2 p-5 text-sm text-ink-2"
      >
        T3 Code OAuth integration requires the Cloudflare Worker storage mode.
      </div>
    );
  }

  if (!isOwner) {
    return <MemberHostsView settings={settings} projects={activeProjects} role={effectiveRole} />;
  }

  return <OwnerHostsView settings={settings} projects={activeProjects} />;
}
