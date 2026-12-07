import type {
  Project,
  ProjectKind,
  T3HostConnectionStatus,
  T3ProjectMapping,
  Task,
} from "@bitig/core";
import type { ResolvedProjectActiveSession } from "./activeSessions";
import type { ProjectBoundHostDisplay } from "./ProjectCard";

export type ProjectTaskFilter = "" | "open" | "done" | "empty";
export type ProjectT3Filter = "" | "active" | "idle";

export interface ProjectFilterState {
  readonly kindFilter: ProjectKind | "";
  readonly taskFilter: ProjectTaskFilter;
  readonly t3Filter: ProjectT3Filter;
  readonly needsHumanOnly: boolean;
}

function findMappedHost(
  mapping: T3ProjectMapping,
  hosts: readonly T3HostConnectionStatus[],
): T3HostConnectionStatus | undefined {
  if (mapping.hostId) {
    return hosts.find((h) => h.id === mapping.hostId);
  }
  return hosts.length === 1 ? hosts[0] : undefined;
}

function resolveHostDisplayLabel(
  host: T3HostConnectionStatus | undefined,
  fallbackHostId: string | undefined,
): string | undefined {
  if (!host) return fallbackHostId;
  return host.label?.trim() ? host.label.trim() : host.mcpUrl || host.id;
}

export function resolveBoundHostDisplay(
  projectId: string,
  mappings: readonly T3ProjectMapping[],
  hosts: readonly T3HostConnectionStatus[],
): ProjectBoundHostDisplay | undefined {
  const mapping = mappings.find((m) => m.projectId === projectId);
  if (!mapping) return undefined;
  const hostLabel = resolveHostDisplayLabel(findMappedHost(mapping, hosts), mapping.hostId);
  return {
    ...(hostLabel ? { hostLabel } : {}),
    folder: mapping.workspaceRoot ?? mapping.t3ProjectTitle,
  };
}

export function countNeedsHumanProjects(
  activeProjects: readonly Project[],
  tasks: readonly Task[],
): number {
  return activeProjects.filter((project) =>
    tasks.some((task) => task.projectId === project.id && task.needsHuman !== undefined),
  ).length;
}

export function countActiveT3Projects(
  activeProjects: readonly Project[],
  activeSessionsByProject: ReadonlyMap<string, readonly ResolvedProjectActiveSession[]>,
): number {
  return activeProjects.filter(
    (project) => (activeSessionsByProject.get(project.id)?.length ?? 0) > 0,
  ).length;
}

export function hasActiveCategoryFilters(filters: ProjectFilterState): boolean {
  return Boolean(
    filters.kindFilter || filters.taskFilter || filters.t3Filter || filters.needsHumanOnly,
  );
}

function matchesTaskFilter(projectTasks: readonly Task[], taskFilter: ProjectTaskFilter): boolean {
  if (taskFilter === "open") {
    return projectTasks.some((t) => t.status === "todo" || t.status === "in_progress");
  }
  if (taskFilter === "done") {
    return (
      projectTasks.length > 0 &&
      projectTasks.every((t) => t.status === "done" || t.status === "archived")
    );
  }
  if (taskFilter === "empty") {
    return projectTasks.length === 0;
  }
  return true;
}

function matchesT3Filter(sessionCount: number, t3Filter: ProjectT3Filter): boolean {
  if (t3Filter === "active") return sessionCount > 0;
  if (t3Filter === "idle") return sessionCount === 0;
  return true;
}

function matchesActiveProjectCriteria(
  project: Project,
  tasks: readonly Task[],
  activeSessionsByProject: ReadonlyMap<string, readonly ResolvedProjectActiveSession[]>,
  filters: ProjectFilterState,
): boolean {
  if (filters.kindFilter && project.kind !== filters.kindFilter) return false;
  const projectTasks = tasks.filter((t) => t.projectId === project.id);
  if (filters.needsHumanOnly && !projectTasks.some((t) => t.needsHuman !== undefined)) {
    return false;
  }
  const sessionCount = activeSessionsByProject.get(project.id)?.length ?? 0;
  if (!matchesT3Filter(sessionCount, filters.t3Filter)) return false;
  return matchesTaskFilter(projectTasks, filters.taskFilter);
}

function matchesSearchQuery(project: Project, searchQuery: string): boolean {
  if (!searchQuery) return true;
  const q = searchQuery.toLowerCase();
  return project.name.toLowerCase().includes(q) || project.description.toLowerCase().includes(q);
}

export interface FilterProjectsOptions {
  readonly projects: readonly Project[];
  readonly isArchivedView: boolean;
  readonly tasks: readonly Task[];
  readonly activeSessionsByProject: ReadonlyMap<string, readonly ResolvedProjectActiveSession[]>;
  readonly filters: ProjectFilterState;
  readonly searchQuery: string;
}

export function filterProjects(options: FilterProjectsOptions): Project[] {
  return options.projects.filter((project) => {
    if (
      !options.isArchivedView &&
      !matchesActiveProjectCriteria(
        project,
        options.tasks,
        options.activeSessionsByProject,
        options.filters,
      )
    ) {
      return false;
    }
    return matchesSearchQuery(project, options.searchQuery);
  });
}
