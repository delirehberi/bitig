import type { Project } from "@bitig/core";
import { ProjectKeyChip } from "./ProjectKeyChip";
import { RemoteProjectOptions } from "./RemoteProjectOptions";
import type { T3Settings } from "./useT3Settings";
import { hostDisplayName, mappingSelectValue, resolveHostForMapping } from "./utils";

export function ProjectMappingRow({
  project,
  settings,
}: {
  readonly project: Project;
  readonly settings: T3Settings;
}) {
  const { hosts, mappings } = settings.data;
  const { savingProjectId, changeMapping } = settings.mappingActions;
  const currentMapping = mappings.find((m) => m.projectId === project.id);
  const boundHost = resolveHostForMapping(hosts, currentMapping);
  const selectId = `t3-project-select-${project.id}`;
  const currentValue = mappingSelectValue(hosts, currentMapping);
  return (
    <div className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-col">
        <label htmlFor={selectId} className="text-sm font-semibold text-ink">
          {project.name}
          {project.key && <ProjectKeyChip projectKey={project.key} />}
        </label>
        {currentMapping && (
          <span className="text-2xs text-ink-3">
            Mapped to <strong className="text-ink-2">{currentMapping.t3ProjectTitle}</strong>
            {boundHost ? ` on ${hostDisplayName(boundHost)}` : ""}
          </span>
        )}
      </div>

      <div className="flex items-center gap-2">
        <select
          id={selectId}
          aria-label={`T3 project for ${project.name}`}
          value={currentValue}
          disabled={savingProjectId === project.id || !hosts.some((h) => !h.expired)}
          onChange={(e) => {
            void changeMapping(project.id, e.target.value);
          }}
          className="min-w-56 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs text-ink focus-visible:outline-focus disabled:opacity-50"
        >
          <option value="">Not mapped</option>
          <RemoteProjectOptions
            hosts={hosts}
            remoteProjectsByHost={settings.remote.remoteProjectsByHost}
            saved={currentMapping && { ...currentMapping, value: currentValue }}
          />
        </select>
      </div>
    </div>
  );
}
