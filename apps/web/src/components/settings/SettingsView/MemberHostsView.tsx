import { Server } from "lucide-react";
import type { OrganisationRole, Project } from "@bitig/core";
import { ProviderHealthSection } from "../ProviderHealthSection";
import { MemberProjectRow } from "./MemberProjectRow";
import { ErrorAlert } from "./StatusMessages";
import type { T3Settings } from "./useT3Settings";

function MemberProjectList({
  settings,
  projects,
}: {
  readonly settings: T3Settings;
  readonly projects: readonly Project[];
}) {
  const { hosts, mappings, isLoading } = settings.data;
  if (isLoading) {
    return (
      <p role="status" className="m-0 text-sm text-ink-3">
        Loading project T3 hosts…
      </p>
    );
  }
  if (projects.length === 0) {
    return <p className="m-0 text-sm text-ink-3">No active projects in this organisation.</p>;
  }
  return (
    <div className="divide-y divide-rule rounded-md border border-rule">
      {projects.map((project) => (
        <MemberProjectRow key={project.id} project={project} hosts={hosts} mappings={mappings} />
      ))}
    </div>
  );
}

/** The read-only T3 tab for organisation members who are not owners. */
export function MemberHostsView({
  settings,
  projects,
  role,
}: {
  readonly settings: T3Settings;
  readonly projects: readonly Project[];
  readonly role: OrganisationRole;
}) {
  const { hosts, providerHealth, isLoading } = settings.data;
  const { error } = settings.status;
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-labelledby="t3-member-hosts-heading"
        className="flex flex-col gap-4 rounded-lg border border-rule bg-paper p-6 shadow-xs"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2
              id="t3-member-hosts-heading"
              className="m-0 flex items-center gap-2 font-display text-lg font-bold text-ink"
            >
              <Server size={18} aria-hidden="true" className="text-accent-ink" />
              Project T3 Hosts
            </h2>
            <p className="m-0 text-xs text-ink-2">
              View the T3 Code host bound to each project in this organisation. Only organisation owners
              can connect, reauthorise, or disconnect hosts, or change a project&apos;s bound host folder.
            </p>
          </div>
          <span className="inline-flex items-center rounded-pill border border-rule bg-paper-2 px-3 py-1 text-xs font-medium text-ink-3">
            Read-only ({role})
          </span>
        </div>

        {error && <ErrorAlert message={error} />}

        <MemberProjectList settings={settings} projects={projects} />
      </section>

      <ProviderHealthSection
        hosts={hosts}
        entries={providerHealth}
        isLoading={isLoading}
        canClear={false}
      />
    </div>
  );
}
