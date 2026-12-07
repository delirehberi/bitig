import {
  DEFAULT_HIERARCHY_MODE,
  blockedByFromError,
  buildMentionIndex,
  buildUmbrellaIndex,
  dependencyLinks,
  hierarchyLinks,
  sortProjectsByActivity,
  type CreateTaskInput,
  type StorageMode,
  type Task,
  type TaskStatus,
  type UpdateTaskInput,
} from "@bitig/core";
import { X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { AuthProvider } from "./auth/auth-context";
import { LoginPage } from "./auth/LoginPage";
import { OnboardingPage } from "./auth/OnboardingPage";
import { RegisterPage } from "./auth/RegisterPage";
import { useAuth } from "./auth/useAuth";
import { ProfileEditView } from "./components/account/ProfileEditView";
import { ProfileView } from "./components/account/ProfileView";
import { SecurityView } from "./components/account/SecurityView";
import { AdminUsersView } from "./components/admin/AdminUsersView";
import { Header } from "./components/Header";
import { OrgMembersView } from "./components/orgs/OrgMembersView";
import { OrgSettingsView } from "./components/orgs/OrgSettingsView";
import { ConversationsPage } from "./components/conversations/ConversationsPage";
import { Overview } from "./components/Overview";
import { QueuePage } from "./components/queue/QueuePage";
import { Reports } from "./components/Reports";
import { ProjectsView } from "./components/projects/ProjectsView";
import { Rail, type NavigationTab } from "./components/Rail";
import { SettingsView } from "./components/settings/SettingsView";
import { BlockedTaskDialog, type BlockedStatusChange } from "./components/tasks/BlockedTaskDialog";
import { DeleteTaskDialog } from "./components/tasks/DeleteTaskDialog";
import { TaskDetailModal } from "./components/tasks/TaskDetailModal";
import { TaskDetailPage } from "./components/tasks/TaskDetailPage";
import { TaskBasketBar } from "./components/tasks/TaskBasketBar";
import { TaskModal } from "./components/tasks/TaskModal";
import { TasksView } from "./components/tasks/TasksView";
import { WebhooksView } from "./components/webhooks/WebhooksView";
import { FeatureFlagsProvider } from "./domain/feature-context";
import { DEFAULT_MODE } from "./domain/modes";
import type { AddAttachmentFileInput } from "./hooks/useAttachments";
import { useNotificationDispatcher } from "./hooks/useBrowserNotifications";
import { useFeatureFlags } from "./hooks/useFeatureFlags";
import { useHealth, type HealthState } from "./hooks/useHealth";
import { useProjects } from "./hooks/useProjects";
import { useAnalyticsProjectTrait, useAnalyticsUserSync, usePageViewTracking } from "./hooks/useAnalytics";
import { dispatchRealtimeEvent, useRealtime } from "./hooks/useRealtime";
import { useApiStorage, useStorage } from "./hooks/useStorage";
import { useT3Runs } from "./hooks/useT3Runs";
import { useTasks, type StatusChangeChoice } from "./hooks/useTasks";
import { useWebhooks } from "./hooks/useWebhooks";
import { LandingPage } from "./landing/LandingPage";
import { findTaskByRef } from "./domain/task-ref";
import { TaskBasketProvider } from "./domain/task-basket-context";
import { TaskMentionsProvider } from "./domain/task-mentions-context";
import { RunProfilesProvider } from "./domain/run-profiles-context";
import { RoleOptionsProvider } from "./domain/task-roles-context";
import { Link } from "./routing/Link";
import { hrefFor, navigate, taskHref, useLocationHref, useRoute, type Route } from "./routing/router";

type WorkspaceRoute = Extract<Route, { name: NavigationTab }>;

interface TasksFilters {
  readonly projectId?: string | undefined;
  readonly needsHuman?: boolean;
  readonly awaitingApproval?: boolean;
  readonly blocked?: boolean;
  readonly taskRef?: string | undefined;
}

function tasksHref({ projectId, needsHuman, awaitingApproval, blocked, taskRef }: TasksFilters): string {
  return hrefFor({
    name: "tasks",
    ...(projectId ? { projectId } : {}),
    ...(needsHuman === true ? { needsHuman: true as const } : {}),
    ...(awaitingApproval === true ? { awaitingApproval: true as const } : {}),
    ...(blocked === true ? { blocked: true as const } : {}),
    ...(taskRef ? { taskRef } : {}),
  });
}

const RAIL_COLLAPSED_STORAGE_KEY = "bitig:rail-collapsed";

function readStoredRailCollapsed(): boolean {
  try {
    return window.localStorage.getItem(RAIL_COLLAPSED_STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

function writeStoredRailCollapsed(collapsed: boolean): void {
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

interface WorkspaceProps {
  readonly mode: StorageMode;
  readonly health: HealthState;
  readonly route: WorkspaceRoute;
}

function Workspace({ mode, health, route }: WorkspaceProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [railCollapsed, setRailCollapsedState] = useState<boolean>(() => readStoredRailCollapsed());
  const locationHref = useLocationHref();

  function setRailCollapsed(collapsed: boolean) {
    setRailCollapsedState(collapsed);
    writeStoredRailCollapsed(collapsed);
  }
  const { profile, user, currentRole, currentOrg } = useAuth();
  const actorName = profile?.displayName ?? user ?? "you";
  const activeTab = route.name;
  const routeProjectId = route.name === "tasks" || route.name === "webhooks" ? route.projectId : undefined;
  const viewTaskRef = route.taskRef;
  const needsHumanOnly = route.name === "tasks" && route.needsHuman === true;
  const awaitingApprovalOnly = route.name === "tasks" && route.awaitingApproval === true;
  const blockedOnly = route.name === "tasks" && route.blocked === true;
  const archivedProjectsOnly = route.name === "projects" && route.archived === true;
  // The conversation screen fills the viewport: its list, thread and composer scroll inside it (#BIT-272).
  const isConversationsRoute = route.name === "conversations" || route.name === "project_conversations";

  const { realtimeSync, feedbackForms } = useFeatureFlags();
  useRealtime(realtimeSync && health.kind === "online");

  const storage = useStorage(mode);
  const apiStorage = useApiStorage();
  // Feedback task actions call the Cloudflare API directly; local mode has none (#BIT-181).
  const feedbackApi = mode === "cloudflare" ? apiStorage : undefined;

  const {
    projects,
    isLoading: isProjectsLoading,
    error: projectsError,
    createProject,
    updateProject,
    deleteProject,
    refreshProjects,
  } = useProjects(storage);
  useAnalyticsProjectTrait(!isProjectsLoading && projects.length > 0);

  const {
    tasks,
    isLoading: isTasksLoading,
    error: tasksError,
    saveTask,
    updateTask,
    completeTask,
    deleteTask,
    resyncTasks,
  } = useTasks(storage);

  const {
    webhooks,
    isLoading: isWebhooksLoading,
    error: webhooksError,
    createWebhook,
    updateWebhook,
    deleteWebhook,
  } = useWebhooks(storage);

  const { runs: agentRuns, activeSessions, umbrellaChildren } = useT3Runs({
    enabled:
      mode === "cloudflare" &&
      (activeTab === "tasks" || activeTab === "task" || viewTaskRef !== undefined),
  });

  // Most recently worked on first, wherever projects are listed.
  const recentProjects = useMemo(() => sortProjectsByActivity(projects, tasks), [projects, tasks]);

  useNotificationDispatcher({ projects, tasks, agentRuns, umbrellaChildren });

  const selectedProjectId = routeProjectId;

  function handleSelectProject(projectId: string | undefined) {
    navigate(hrefFor(projectId ? { name: "tasks", projectId } : { name: "tasks" }));
  }

  // Changing a filter refines the current page rather than opening a new one.
  function refineTasks(change: TasksFilters) {
    const current: TasksFilters = {
      projectId: selectedProjectId,
      needsHuman: needsHumanOnly,
      awaitingApproval: awaitingApprovalOnly,
      blocked: blockedOnly,
      taskRef: viewTaskRef,
    };
    navigate(tasksHref({ ...current, ...change }), { replace: true });
  }

  function handleFilterProject(projectId: string | undefined) {
    refineTasks({ projectId });
  }

  function handleFilterNeedsHuman(only: boolean) {
    refineTasks({ needsHuman: only });
  }

  function handleFilterAwaitingApproval(only: boolean) {
    refineTasks({ awaitingApproval: only });
  }

  function handleFilterBlocked(only: boolean) {
    refineTasks({ blocked: only });
  }

  // Opening or closing a task keeps the current page and filters, so the URL can be copied either way.
  function handleViewTask(taskRef: string | undefined) {
    navigate(taskHref(taskRef, locationHref), { replace: true });
  }

  function handleFilterWebhooksProject(projectId: string | undefined) {
    navigate(
      hrefFor({
        name: "webhooks",
        ...(projectId ? { projectId } : {}),
        ...(viewTaskRef ? { taskRef: viewTaskRef } : {}),
      }),
      { replace: true },
    );
  }

  const [editModalState, setEditModalState] = useState<{
    isOpen: boolean;
    task: Task | null;
    openKey: number;
  }>({
    isOpen: false,
    task: null,
    openKey: 0,
  });
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [blockedChange, setBlockedChange] = useState<BlockedStatusChange | null>(null);

  const pageTask =
    route.name === "task" ? (findTaskByRef(route.ref, recentProjects, tasks) ?? null) : null;
  const pageTaskMissing =
    route.name === "task" && pageTask === null && !isTasksLoading && tasksError === null;

  const viewTask =
    activeTab !== "tasks" && viewTaskRef !== undefined
      ? (findTaskByRef(viewTaskRef, recentProjects, tasks) ?? null)
      : null;
  const viewTaskMissing =
    activeTab !== "tasks" &&
    viewTaskRef !== undefined &&
    viewTask === null &&
    !isTasksLoading &&
    tasksError === null;
  const mentionIndex = useMemo(
    () => (activeTab === "tasks" ? undefined : buildMentionIndex(tasks, recentProjects)),
    [activeTab, tasks, recentProjects],
  );
  const hierarchyMode = health.kind === "online" ? health.hierarchyMode : DEFAULT_HIERARCHY_MODE;
  const umbrellaIndex = useMemo(
    () =>
      activeTab === "tasks"
        ? undefined
        : buildUmbrellaIndex({
            tasks,
            projects: recentProjects,
            runs: agentRuns,
            runChildren: umbrellaChildren,
            mode: hierarchyMode,
          }),
    [activeTab, tasks, recentProjects, agentRuns, umbrellaChildren, hierarchyMode],
  );

  async function confirmIfBlocked(
    task: Task,
    status: TaskStatus,
    change: (choice: StatusChangeChoice) => Promise<Task>,
  ): Promise<void> {
    try {
      await change({});
    } catch (err: unknown) {
      const blockedBy = blockedByFromError(err);
      if (blockedBy === undefined) throw err;
      setBlockedChange({ task, status, blockedBy, override: () => change({ overrideBlocked: true }) });
    }
  }

  async function uploadStagedAttachments(
    taskId: string,
    attachments: readonly AddAttachmentFileInput[] | undefined,
  ) {
    if (!attachments || attachments.length === 0) return;
    for (const file of attachments) {
      const added = await storage.addAttachment({ ...file, taskId }, { actor: actorName });
      dispatchRealtimeEvent({ type: "attachment.created", attachment: added });
    }
  }

  async function handleEditModalSubmit(
    input: CreateTaskInput,
    attachments?: readonly AddAttachmentFileInput[],
  ) {
    const editing = editModalState.task;
    if (editing) {
      const patch: UpdateTaskInput = {
        ...input,
        needsHuman: input.needsHuman ?? null,
        parentId: input.parentId ?? null,
        dependsOn: input.dependsOn ?? null,
        pendingApproval: undefined,
      };
      await confirmIfBlocked(editing, input.status ?? editing.status, (choice) =>
        updateTask(editing.id, patch, choice),
      );
      await uploadStagedAttachments(editing.id, attachments);
    } else {
      const created = await saveTask(input);
      await uploadStagedAttachments(created.id, attachments);
    }
  }

  async function handleDeleteTask(id: string) {
    await deleteTask(id);
    if (route.name === "task" && pageTask?.id === id) {
      navigate(hrefFor({ name: "tasks" }));
    }
  }

  return (
    <div
      data-testid="workspace-shell"
      data-rail-collapsed={railCollapsed ? "true" : "false"}
      className={`min-h-dvh md:grid ${
        railCollapsed
          ? "md:grid-cols-[minmax(0,1fr)]"
          : "md:grid-cols-[var(--rail-width)_minmax(0,1fr)]"
      }`}
    >
      {!railCollapsed && (
        <Rail
          activeTab={activeTab}
          onCollapse={() => {
            setRailCollapsed(true);
          }}
        />
      )}

      <div
        className={`flex min-w-0 flex-col ${
          activeTab === "task" ? "md:h-dvh md:overflow-hidden" : ""
        } ${isConversationsRoute ? "h-dvh overflow-hidden" : ""}`}
      >
        <Header
          mode={mode}
          health={health}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onExpandRail={
            railCollapsed
              ? () => {
                  setRailCollapsed(false);
                }
              : undefined
          }
        />

        <TaskMentionsProvider projects={projects} tasks={tasks}>
          <RoleOptionsProvider orgSlug={mode === "cloudflare" ? currentOrg?.slug : undefined}>
          <RunProfilesProvider enabled={mode === "cloudflare"} scopeKey={currentOrg?.id}>
          <main
            className={
              activeTab === "task"
                ? "flex min-h-0 flex-1 flex-col px-4 pt-3 pb-4 md:overflow-hidden md:px-6 md:pt-4 md:pb-4"
                : isConversationsRoute
                  ? "flex min-h-0 flex-1 flex-col overflow-hidden"
                  : "px-5 pt-8 pb-16 md:px-10 md:pt-10"
            }
          >
            {viewTaskMissing && (
              <div
                role="alert"
                className="mb-6 flex items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2"
              >
                <span>
                  No task <span className="font-mono font-semibold text-ink">{viewTaskRef}</span> was found. It may have
                  been deleted, or its project key changed.
                </span>
                <button
                  type="button"
                  onClick={() => {
                    handleViewTask(undefined);
                  }}
                  aria-label="Dismiss"
                  className="rounded-md p-1 text-ink-3 hover:text-ink focus-visible:outline-focus"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
            )}

            {activeTab === "overview" && (
              <Overview
                mode={mode}
                projects={projects.filter((project) => !project.archived)}
                tasks={tasks}
                onArchiveTask={(t) => {
                  void updateTask(t.id, { status: "archived" });
                }}
                onApproveTask={(t) => {
                  void updateTask(t.id, { pendingApproval: null, status: "todo" });
                }}
              />
            )}

            {(route.name === "conversations" || route.name === "project_conversations") && (
              <ConversationsPage
                route={route}
                projects={projects.filter((project) => !project.archived)}
                isProjectsLoading={isProjectsLoading}
                taskSource={{ tasks, updateTask, resyncTasks }}
                onProjectsChanged={refreshProjects}
              />
            )}

            {activeTab === "queue" && (
              <QueuePage
                mode={mode}
                projects={projects.filter((project) => !project.archived)}
                focusOnArrival={route.focusPrompt === true}
              />
            )}

            {activeTab === "reports" && (
              <Reports projects={projects.filter((project) => !project.archived)} tasks={tasks} />
            )}

            {activeTab === "projects" && (
              <ProjectsView
                projects={recentProjects}
                tasks={tasks}
                isLoading={isProjectsLoading}
                error={projectsError}
                onCreateProject={createProject}
                onUpdateProject={updateProject}
                onDeleteProject={deleteProject}
                onSelectProject={handleSelectProject}
                hostFolderEnabled={mode === "cloudflare" && currentRole === "owner"}
                feedbackFormsEnabled={feedbackForms}
                canEditFeedbackForms={currentRole !== "viewer"}
                memoryEnabled={mode === "cloudflare"}
                canEditMemory={currentRole !== "viewer"}
                searchQuery={searchQuery}
                archivedView={archivedProjectsOnly}
                onArchivedViewChange={(archived) => {
                  navigate(
                    hrefFor({
                      name: "projects",
                      ...(archived ? { archived: true as const } : {}),
                      ...(viewTaskRef ? { taskRef: viewTaskRef } : {}),
                    }),
                  );
                }}
              />
            )}

            {activeTab === "tasks" && (
              <TasksView
                tasks={tasks}
                projects={recentProjects}
                agentRuns={agentRuns}
                activeSessions={activeSessions}
                umbrellaChildren={umbrellaChildren}
                hierarchyMode={hierarchyMode}
                isLoading={isTasksLoading}
                error={tasksError}
                selectedProjectId={selectedProjectId}
                onSelectProject={handleFilterProject}
                needsHumanOnly={needsHumanOnly}
                onNeedsHumanOnlyChange={handleFilterNeedsHuman}
                awaitingApprovalOnly={awaitingApprovalOnly}
                onAwaitingApprovalOnlyChange={handleFilterAwaitingApproval}
                blockedOnly={blockedOnly}
                onBlockedOnlyChange={handleFilterBlocked}
                viewTaskRef={viewTaskRef}
                onViewTaskChange={handleViewTask}
                onSaveTask={saveTask}
                onUpdateTask={updateTask}
                onCompleteTask={completeTask}
                onDeleteTask={deleteTask}
                searchQuery={searchQuery}
                storage={storage}
                feedbackApi={feedbackApi}
              />
            )}

            {route.name === "task" && (
              isTasksLoading ? (
                <p role="status" className="py-12 text-center text-sm text-ink-3">
                  Loading task…
                </p>
              ) : pageTaskMissing ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2"
                >
                  <span>
                    No task <span className="font-mono font-semibold text-ink">{route.ref}</span> was found. It may have
                    been deleted, or its project key changed.
                  </span>
                  <Link
                    href={hrefFor({ name: "tasks" })}
                    className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink hover:bg-paper-3 focus-visible:outline-focus"
                  >
                    Back to Tasks
                  </Link>
                </div>
              ) : pageTask ? (
                <TaskDetailPage
                  task={pageTask}
                  feedbackApi={feedbackApi}
                  projects={recentProjects}
                  tasks={tasks}
                  agentRun={agentRuns.find((r) => r.taskId === pageTask.id)}
                  agentRuns={agentRuns}
                  activeSessions={activeSessions}
                  isUmbrella={umbrellaIndex ? umbrellaIndex.isUmbrella(pageTask.id) : false}
                  hierarchy={hierarchyLinks(pageTask, tasks, recentProjects)}
                  hierarchyMode={hierarchyMode}
                  onEdit={(t) => {
                    setEditModalState((prev) => ({
                      isOpen: true,
                      task: t,
                      openKey: prev.openKey + 1,
                    }));
                  }}
                  onDelete={(t) => {
                    setDeleteTarget(t);
                  }}
                  onComplete={(t) => {
                    void confirmIfBlocked(t, "done", (choice) => completeTask(t.id, choice));
                  }}
                  onStatusChange={(t, status) => {
                    void confirmIfBlocked(t, status, (choice) =>
                      updateTask(t.id, { status }, choice),
                    );
                  }}
                  onArchive={(t) => {
                    void updateTask(t.id, { status: "archived" });
                  }}
                  onChecklistChange={(t, checklist) => updateTask(t.id, { checklist })}
                  onNeedsHumanResolve={(t) => {
                    void updateTask(t.id, { needsHuman: null });
                  }}
                  onApprove={(t) => {
                    void updateTask(t.id, { pendingApproval: null, status: "todo" });
                  }}
                  onNotificationLevelChange={(t, runNotificationLevel) =>
                    updateTask(t.id, { runNotificationLevel })
                  }
                  onRoleChange={(t, roleId) => updateTask(t.id, { roleId })}
                  onMoveToBacklog={(t) => {
                    void updateTask(t.id, { pendingApproval: true, status: "todo" });
                  }}
                  storage={storage}
                  links={mentionIndex ? mentionIndex.linksFor(pageTask) : undefined}
                  dependencies={dependencyLinks(pageTask, tasks, recentProjects)}
                />
              ) : null
            )}

            {activeTab === "webhooks" && (
              <WebhooksView
                webhooks={webhooks}
                projects={recentProjects}
                isLoading={isWebhooksLoading}
                error={webhooksError}
                selectedProjectId={selectedProjectId}
                onSelectProjectFilter={handleFilterWebhooksProject}
                onOpenProjectTasks={handleSelectProject}
                onCreateWebhook={createWebhook}
                onUpdateWebhook={updateWebhook}
                onDeleteWebhook={deleteWebhook}
                searchQuery={searchQuery}
              />
            )}

            {activeTab === "settings" && (
              <SettingsView
                mode={mode}
                projects={recentProjects}
                role={currentRole}
              />
            )}

            {activeTab === "profile" && <ProfileView />}
            {activeTab === "settings_profile" && <ProfileEditView />}
            {activeTab === "settings_security" && <SecurityView />}
            {route.name === "org_settings" && <OrgSettingsView slug={route.slug} />}
            {route.name === "org_members" && <OrgMembersView slug={route.slug} />}
            {activeTab === "admin_users" && <AdminUsersView />}

            {activeTab !== "tasks" && (
              <>
                <TaskDetailModal
                  task={viewTask}
                  projects={recentProjects}
                  tasks={tasks}
                  agentRun={viewTask ? agentRuns.find((r) => r.taskId === viewTask.id) : undefined}
                  agentRuns={agentRuns}
                  activeSessions={activeSessions}
                  isUmbrella={viewTask && umbrellaIndex ? umbrellaIndex.isUmbrella(viewTask.id) : false}
                  hierarchy={viewTask ? hierarchyLinks(viewTask, tasks, recentProjects) : undefined}
                  hierarchyMode={hierarchyMode}
                  onClose={() => {
                    handleViewTask(undefined);
                  }}
                  onEdit={(t) => {
                    handleViewTask(undefined);
                    setEditModalState((prev) => ({
                      isOpen: true,
                      task: t,
                      openKey: prev.openKey + 1,
                    }));
                  }}
                  onDelete={(t) => {
                    handleViewTask(undefined);
                    setDeleteTarget(t);
                  }}
                  onComplete={(t) => {
                    void confirmIfBlocked(t, "done", (choice) => completeTask(t.id, choice));
                  }}
                  onArchive={(t) => {
                    handleViewTask(undefined);
                    void updateTask(t.id, { status: "archived" });
                  }}
                  onChecklistChange={(t, checklist) => updateTask(t.id, { checklist })}
                  onNeedsHumanResolve={(t) => {
                    void updateTask(t.id, { needsHuman: null });
                  }}
                  onApprove={(t) => {
                    void updateTask(t.id, { pendingApproval: null, status: "todo" });
                  }}
                  onNotificationLevelChange={(t, runNotificationLevel) =>
                    updateTask(t.id, { runNotificationLevel })
                  }
                  onRoleChange={(t, roleId) => updateTask(t.id, { roleId })}
                  onMoveToBacklog={(t) => {
                    void updateTask(t.id, { pendingApproval: true, status: "todo" });
                  }}
                  storage={storage}
                  links={viewTask && mentionIndex ? mentionIndex.linksFor(viewTask) : undefined}
                  dependencies={viewTask ? dependencyLinks(viewTask, tasks, recentProjects) : undefined}
                />

                <TaskModal
                  key={`${editModalState.task?.id ?? "new"}-${String(editModalState.openKey)}`}
                  isOpen={editModalState.isOpen}
                  task={editModalState.task}
                  projects={recentProjects}
                  defaultProjectId={selectedProjectId ?? pageTask?.projectId}
                  tasks={tasks}
                  storage={storage}
                  onClose={() => {
                    setEditModalState((prev) => ({
                      ...prev,
                      isOpen: false,
                      task: null,
                    }));
                  }}
                  onSubmit={handleEditModalSubmit}
                />

                <BlockedTaskDialog
                  change={blockedChange}
                  onClose={() => {
                    setBlockedChange(null);
                  }}
                />

                <DeleteTaskDialog
                  isOpen={Boolean(deleteTarget)}
                  task={deleteTarget}
                  onClose={() => {
                    setDeleteTarget(null);
                  }}
                  onConfirm={handleDeleteTask}
                />
              </>
            )}
          </main>
          <TaskBasketBar />
          </RunProfilesProvider>
          </RoleOptionsProvider>
        </TaskMentionsProvider>
      </div>
    </div>
  );
}

function LoadingScreen({ label }: { readonly label: string }) {
  return (
    <p role="status" className="grid min-h-dvh place-items-center text-sm text-ink-3">
      {label}
    </p>
  );
}

/** Replaces the current history entry; used when a URL can't be shown as is. */
function Redirect({ to }: { readonly to: string }) {
  useEffect(() => {
    navigate(to, { replace: true });
  }, [to]);
  return <LoadingScreen label="Loading workspace…" />;
}

/**
 * Picks the page for the current URL. With dashboard sign-in, every page but
 * /login and /register needs a session: signed-out visitors go to /login?next=<where they were>,
 * and signed-in visitors without an organisation go to onboarding.
 */
function Pages({ mode, health }: { readonly mode: StorageMode; readonly health: HealthState }) {
  const route = useRoute();
  const href = useLocationHref();
  const { status, needsOnboarding } = useAuth();
  const { passwordLogin } = useFeatureFlags();
  useAnalyticsUserSync();

  // App renders the landing page itself; this only narrows the route type.
  if (route.name === "not_found" || route.name === "landing") return <Redirect to={hrefFor({ name: "overview" })} />;

  if (!passwordLogin) {
    if (route.name === "login" || route.name === "register") {
      return <Redirect to={route.next ?? hrefFor({ name: "overview" })} />;
    }
    return <Workspace mode={mode} health={health} route={route} />;
  }

  if (status === "checking") return <LoadingScreen label="Checking your session…" />;

  if (route.name === "login") {
    if (status === "authenticated") return <Redirect to={route.next ?? hrefFor({ name: "overview" })} />;
    return <LoginPage next={route.next} invite={route.invite} />;
  }

  if (route.name === "register") {
    if (status === "authenticated") return <Redirect to={route.next ?? hrefFor({ name: "overview" })} />;
    return <RegisterPage next={route.next} invite={route.invite} />;
  }

  if (status === "unauthenticated") {
    const next = route.name === "overview" && route.taskRef === undefined ? undefined : href;
    return <Redirect to={hrefFor(next ? { name: "login", next } : { name: "login" })} />;
  }

  if (needsOnboarding) {
    return <OnboardingPage />;
  }

  return <Workspace mode={mode} health={health} route={route} />;
}

/**
 * The storage mode is chosen per deployment (the Worker's STORAGE_MODE var) and
 * reported by /health. Storage is only built once that answer is known, so no
 * requests go to a guessed backend; an unreachable Worker falls back to the default.
 */
function Dashboard() {
  const health = useHealth();

  if (health.kind === "checking") return <LoadingScreen label="Loading workspace…" />;

  const mode = health.kind === "online" ? health.storageMode : DEFAULT_MODE;

  return (
    <FeatureFlagsProvider mode={mode}>
      <TaskBasketProvider enabled={mode === "cloudflare"}>
        <SessionGate mode={mode} health={health} />
      </TaskBasketProvider>
    </FeatureFlagsProvider>
  );
}

function SessionGate({ mode, health }: { readonly mode: StorageMode; readonly health: HealthState }) {
  const { passwordLogin } = useFeatureFlags();
  return (
    <AuthProvider enabled={passwordLogin}>
      <Pages mode={mode} health={health} />
    </AuthProvider>
  );
}

/** `/` is the public landing page; it needs no Worker, so it renders before the health check. */
export function App() {
  usePageViewTracking();
  const route = useRoute();
  if (route.name === "landing") return <LandingPage />;
  return <Dashboard />;
}
