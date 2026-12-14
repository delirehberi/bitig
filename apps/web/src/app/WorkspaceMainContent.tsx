import { X } from "lucide-react";
import { ProfileEditView } from "../components/account/ProfileEditView";
import { ProfileView } from "../components/account/ProfileView";
import { SecurityView } from "../components/account/SecurityView";
import { AdminUsersView } from "../components/admin/AdminUsersView";
import { ConversationsPage } from "../components/conversations/ConversationsPage";
import { OrgMembersView } from "../components/orgs/OrgMembersView";
import { OrgSettingsView } from "../components/orgs/OrgSettingsView";
import { Overview } from "../components/Overview";
import { ProjectsView } from "../components/projects/ProjectsView";
import { QueuePage } from "../components/queue/QueuePage";
import { Reports } from "../components/Reports";
import { SettingsView } from "../components/settings/SettingsView";
import { TasksView } from "../components/tasks/TasksView";
import { WebhooksView } from "../components/webhooks/WebhooksView";
import type { WorkspaceState } from "./useWorkspaceState";
import { WorkspaceOverlays } from "./WorkspaceOverlays";
import type { WorkspaceRoute } from "./workspace-routing";
import { WorkspaceProjectRouteView } from "./WorkspaceProjectRouteView";
import { WorkspaceTaskRouteView } from "./WorkspaceTaskRouteView";

function mainClassName(activeTab: WorkspaceRoute["name"], isConversationsRoute: boolean): string {
  if (activeTab === "task") {
    return "flex min-h-0 flex-1 flex-col px-4 pt-3 pb-4 md:overflow-hidden md:px-6 md:pt-4 md:pb-4";
  }
  if (isConversationsRoute) return "flex min-h-0 flex-1 flex-col overflow-hidden";
  return "px-5 pt-8 pb-16 md:px-10 md:pt-10";
}

function MissingViewTaskAlert({
  taskRef,
  onDismiss,
}: {
  readonly taskRef: string | undefined;
  readonly onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      className="mb-6 flex items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2"
    >
      <span>
        No task <span className="font-mono font-semibold text-ink">{taskRef}</span> was found. It may have been deleted,
        or its project key changed.
      </span>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="rounded-md p-1 text-ink-3 hover:text-ink focus-visible:outline-focus"
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

function ConnectedProjectsView({ state }: { readonly state: WorkspaceState }) {
  const { collections, nav, routeFlags, mode, currentRole, searchQuery } = state;
  const { projectsState, tasksState, recentProjects } = collections;
  return (
    <ProjectsView
      projects={recentProjects}
      tasks={tasksState.tasks}
      isLoading={projectsState.isLoading}
      error={projectsState.error}
      onCreateProject={projectsState.createProject}
      onUpdateProject={projectsState.updateProject}
      onDeleteProject={projectsState.deleteProject}
      onSelectProject={nav.handleSelectProject}
      hostFolderEnabled={mode === "cloudflare" && currentRole === "owner"}
      searchQuery={searchQuery}
      archivedView={routeFlags.archivedProjectsOnly}
      onArchivedViewChange={nav.handleArchivedProjectsChange}
    />
  );
}

function ConnectedTasksView({ state }: { readonly state: WorkspaceState }) {
  const { collections, nav, routeFlags, taskLookup, searchQuery } = state;
  const { tasksState, t3State, recentProjects, storage, feedbackApi } = collections;
  return (
    <TasksView
      tasks={tasksState.tasks}
      projects={recentProjects}
      agentRuns={t3State.runs}
      activeSessions={t3State.activeSessions}
      umbrellaChildren={t3State.umbrellaChildren}
      hierarchyMode={taskLookup.hierarchyMode}
      isLoading={tasksState.isLoading}
      error={tasksState.error}
      selectedProjectId={routeFlags.selectedProjectId}
      onSelectProject={nav.handleFilterProject}
      needsHumanOnly={routeFlags.needsHumanOnly}
      onNeedsHumanOnlyChange={nav.handleFilterNeedsHuman}
      awaitingApprovalOnly={routeFlags.awaitingApprovalOnly}
      onAwaitingApprovalOnlyChange={nav.handleFilterAwaitingApproval}
      blockedOnly={routeFlags.blockedOnly}
      onBlockedOnlyChange={nav.handleFilterBlocked}
      stalledOnly={routeFlags.stalledOnly}
      onStalledOnlyChange={nav.handleFilterStalled}
      viewTaskRef={routeFlags.viewTaskRef}
      onViewTaskChange={nav.handleViewTask}
      onSaveTask={tasksState.saveTask}
      onUpdateTask={tasksState.updateTask}
      onCompleteTask={tasksState.completeTask}
      onDeleteTask={tasksState.deleteTask}
      searchQuery={searchQuery}
      storage={storage}
      feedbackApi={feedbackApi}
    />
  );
}

function ConnectedWebhooksView({ state }: { readonly state: WorkspaceState }) {
  const { collections, nav, routeFlags, searchQuery } = state;
  const { webhooksState, recentProjects } = collections;
  return (
    <WebhooksView
      webhooks={webhooksState.webhooks}
      projects={recentProjects}
      isLoading={webhooksState.isLoading}
      error={webhooksState.error}
      selectedProjectId={routeFlags.selectedProjectId}
      onSelectProjectFilter={nav.handleFilterWebhooksProject}
      onOpenProjectTasks={nav.handleSelectProject}
      onCreateWebhook={webhooksState.createWebhook}
      onUpdateWebhook={webhooksState.updateWebhook}
      onDeleteWebhook={webhooksState.deleteWebhook}
      searchQuery={searchQuery}
    />
  );
}

function DashboardTabRoutes({ state }: { readonly state: WorkspaceState }) {
  const { route, mode, collections } = state;
  const { activeProjects, projectsState, tasksState } = collections;
  if (route.name === "overview") {
    return (
      <Overview
        mode={mode}
        projects={activeProjects}
        tasks={tasksState.tasks}
        onArchiveTask={(t) => {
          void tasksState.updateTask(t.id, { status: "archived" });
        }}
        onApproveTask={(t) => {
          void tasksState.updateTask(t.id, { pendingApproval: null, status: "todo" });
        }}
      />
    );
  }
  if (route.name === "conversations" || route.name === "project_conversations") {
    return (
      <ConversationsPage
        route={route}
        projects={activeProjects}
        isProjectsLoading={projectsState.isLoading}
        taskSource={{ tasks: tasksState.tasks, updateTask: tasksState.updateTask, resyncTasks: tasksState.resyncTasks }}
        onProjectsChanged={projectsState.refreshProjects}
      />
    );
  }
  if (route.name === "queue") {
    return <QueuePage mode={mode} projects={activeProjects} focusOnArrival={route.focusPrompt === true} />;
  }
  if (route.name === "reports") return <Reports projects={activeProjects} tasks={tasksState.tasks} />;
  return null;
}

function ManagementTabRoutes({ state }: { readonly state: WorkspaceState }) {
  const { route, mode, currentRole, collections } = state;
  if (route.name === "projects") return <ConnectedProjectsView state={state} />;
  if (route.name === "project") {
    return <WorkspaceProjectRouteView projectRef={route.ref} tab={route.tab} state={state} />;
  }
  if (route.name === "tasks") return <ConnectedTasksView state={state} />;
  if (route.name === "task") return <WorkspaceTaskRouteView taskRef={route.ref} state={state} />;
  if (route.name === "webhooks") return <ConnectedWebhooksView state={state} />;
  if (route.name === "settings") {
    return <SettingsView mode={mode} projects={collections.recentProjects} role={currentRole} />;
  }
  return null;
}

function AccountAndAdminRoutes({ route }: { readonly route: WorkspaceRoute }) {
  if (route.name === "profile") return <ProfileView />;
  if (route.name === "settings_profile") return <ProfileEditView />;
  if (route.name === "settings_security") return <SecurityView />;
  if (route.name === "org_settings") return <OrgSettingsView slug={route.slug} />;
  if (route.name === "org_members") return <OrgMembersView slug={route.slug} />;
  if (route.name === "admin_users") return <AdminUsersView />;
  return null;
}

export function WorkspaceMainContent({ state }: { readonly state: WorkspaceState }) {
  const { route, routeFlags, taskLookup, nav } = state;
  return (
    <main className={mainClassName(routeFlags.activeTab, routeFlags.isConversationsRoute)}>
      {taskLookup.viewTaskMissing && (
        <MissingViewTaskAlert
          taskRef={routeFlags.viewTaskRef}
          onDismiss={() => {
            nav.handleViewTask(undefined);
          }}
        />
      )}
      <DashboardTabRoutes state={state} />
      <ManagementTabRoutes state={state} />
      <AccountAndAdminRoutes route={route} />
      <WorkspaceOverlays state={state} />
    </main>
  );
}
