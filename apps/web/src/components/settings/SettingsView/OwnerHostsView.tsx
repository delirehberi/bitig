import type { Project } from "@bitig/core";
import { ProviderHealthSection } from "../ProviderHealthSection";
import { HostsSection } from "./HostsSection";
import { IdeasWorkspaceSection } from "./IdeasWorkspaceSection";
import { ProjectMappingSection } from "./ProjectMappingSection";
import { ErrorAlert, SuccessBanner } from "./StatusMessages";
import type { T3Settings } from "./useT3Settings";

export function OwnerHostsView({
  settings,
  projects,
}: {
  readonly settings: T3Settings;
  readonly projects: readonly Project[];
}) {
  const { hosts, providerHealth, isLoading } = settings.data;
  const { banner, error } = settings.status;
  const { clearingHealthKey, clearProviderHealth } = settings.healthActions;
  return (
    <div className="flex flex-col gap-8">
      {banner && <SuccessBanner message={banner} />}

      {error && <ErrorAlert message={error} />}

      <HostsSection settings={settings} projects={projects} />

      <ProjectMappingSection settings={settings} projects={projects} />

      <IdeasWorkspaceSection settings={settings} />

      <ProviderHealthSection
        hosts={hosts}
        entries={providerHealth}
        isLoading={isLoading}
        canClear={true}
        clearingKey={clearingHealthKey}
        onClear={(entry) => {
          void clearProviderHealth(entry);
        }}
      />
    </div>
  );
}
