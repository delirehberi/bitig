import type { NavigationTab } from "../components/Rail";
import { hrefFor, navigate, taskHref, type Route } from "../routing/router";

export type WorkspaceRoute = Extract<Route, { name: NavigationTab }>;

interface TasksFilters {
  readonly projectId?: string | undefined;
  readonly needsHuman?: boolean;
  readonly awaitingApproval?: boolean;
  readonly blocked?: boolean;
  readonly stalled?: boolean;
  readonly taskRef?: string | undefined;
}

function tasksHref({ projectId, needsHuman, awaitingApproval, blocked, stalled, taskRef }: TasksFilters): string {
  return hrefFor({
    name: "tasks",
    ...(projectId ? { projectId } : {}),
    ...(needsHuman === true ? { needsHuman: true as const } : {}),
    ...(awaitingApproval === true ? { awaitingApproval: true as const } : {}),
    ...(blocked === true ? { blocked: true as const } : {}),
    ...(stalled === true ? { stalled: true as const } : {}),
    ...(taskRef ? { taskRef } : {}),
  });
}

const RAIL_COLLAPSED_STORAGE_KEY = "bitig:rail-collapsed";

export function readStoredRailCollapsed(): boolean {
  try {
    return window.localStorage.getItem(RAIL_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeStoredRailCollapsed(collapsed: boolean): void {
  try {
    if (collapsed) {
      window.localStorage.setItem(RAIL_COLLAPSED_STORAGE_KEY, "true");
    } else {
      window.localStorage.removeItem(RAIL_COLLAPSED_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

export interface WorkspaceRouteFlags {
  readonly activeTab: NavigationTab;
  readonly selectedProjectId: string | undefined;
  readonly viewTaskRef: string | undefined;
  readonly needsHumanOnly: boolean;
  readonly awaitingApprovalOnly: boolean;
  readonly blockedOnly: boolean;
  readonly stalledOnly: boolean;
  readonly archivedProjectsOnly: boolean;
  readonly isConversationsRoute: boolean;
}

function extractTaskFlags(route: WorkspaceRoute) {
  if (route.name !== "tasks") {
    return { needsHumanOnly: false, awaitingApprovalOnly: false, blockedOnly: false, stalledOnly: false };
  }
  return {
    needsHumanOnly: route.needsHuman === true,
    awaitingApprovalOnly: route.awaitingApproval === true,
    blockedOnly: route.blocked === true,
    stalledOnly: route.stalled === true,
  };
}

export function deriveRouteFlags(route: WorkspaceRoute): WorkspaceRouteFlags {
  const selectedProjectId = route.name === "tasks" || route.name === "webhooks" ? route.projectId : undefined;
  return {
    activeTab: route.name,
    selectedProjectId,
    viewTaskRef: route.taskRef,
    ...extractTaskFlags(route),
    archivedProjectsOnly: route.name === "projects" && route.archived === true,
    // The conversation screen fills the viewport: its list, thread and composer scroll inside it (#BIT-272).
    isConversationsRoute: route.name === "conversations" || route.name === "project_conversations",
  };
}

export function createWorkspaceNavigation(flags: WorkspaceRouteFlags, locationHref: string) {
  const refineTasks = (change: TasksFilters) => {
    const current: TasksFilters = {
      projectId: flags.selectedProjectId,
      needsHuman: flags.needsHumanOnly,
      awaitingApproval: flags.awaitingApprovalOnly,
      blocked: flags.blockedOnly,
      stalled: flags.stalledOnly,
      taskRef: flags.viewTaskRef,
    };
    navigate(tasksHref({ ...current, ...change }), { replace: true });
  };
  const taskSpread = flags.viewTaskRef ? { taskRef: flags.viewTaskRef } : {};

  return {
    handleSelectProject: (projectId: string | undefined) => {
      navigate(hrefFor(projectId ? { name: "tasks", projectId } : { name: "tasks" }));
    },
    handleFilterProject: (projectId: string | undefined) => {
      refineTasks({ projectId });
    },
    handleFilterNeedsHuman: (only: boolean) => {
      refineTasks({ needsHuman: only });
    },
    handleFilterAwaitingApproval: (only: boolean) => {
      refineTasks({ awaitingApproval: only });
    },
    handleFilterBlocked: (only: boolean) => {
      refineTasks({ blocked: only });
    },
    handleFilterStalled: (only: boolean) => {
      refineTasks({ stalled: only });
    },
    handleViewTask: (taskRef: string | undefined) => {
      navigate(taskHref(taskRef, locationHref), { replace: true });
    },
    handleFilterWebhooksProject: (projectId: string | undefined) => {
      navigate(hrefFor({ name: "webhooks", ...(projectId ? { projectId } : {}), ...taskSpread }), { replace: true });
    },
    handleArchivedProjectsChange: (archived: boolean) => {
      navigate(hrefFor({ name: "projects", ...(archived ? { archived: true as const } : {}), ...taskSpread }));
    },
  };
}
