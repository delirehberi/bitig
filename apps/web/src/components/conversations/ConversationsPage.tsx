import { useCallback, useContext, useEffect, useState } from "react";
import { FolderKanban } from "lucide-react";
import {
  extractTaskMentions,
  type Project,
  type ProjectT3Thread,
  type T3ThreadMessage,
  type UpdateProjectT3ThreadInput,
} from "@bitig/core";
import { TaskMentionsContext, type MentionResolver } from "../../domain/task-mentions";
import { Link } from "../../routing/Link";
import { hrefFor, navigate, useLocationHref, type ConversationsRoute } from "../../routing/router";
import { distillProjectT3Thread, updateProjectT3Thread } from "../../services/t3";
import type { ConversationDetailsProps } from "./ConversationDetails";
import { ConversationDetailsPanels } from "./ConversationDetailsPanels";
import { ConversationList } from "./ConversationList";
import { ConversationTaskGroup } from "./ConversationTaskGroup";
import { ConversationView } from "./ConversationView";
import { NewConversationPanel } from "./NewConversationPanel";
import {
  DEFAULT_CONVERSATION_FILTERS,
  NO_PROJECT_FILTER,
  buildTaskDiscussionPrompt,
  filterConversationRows,
  findProjectByRouteKey,
  markConversationSeen,
  conversationHref,
  newConversationHref,
  parseConversationLaunchParams,
  projectRouteKey,
  readConversationSeen,
  readConversationTaskSeed,
  recordConversationLinkedTasks,
  resolveConversationLinkedTasks,
  safeHttpUrl,
  sortConversations,
  type ConversationFilters,
  type ConversationLinkedTask,
  type ConversationRow,
  type ConversationSeenMap,
} from "./conversation-model";
import { tasksForConversation } from "./conversation-tasks";
import { useConversationTaskSync } from "./useConversationTaskSync";
import { useConversationThreads } from "./useConversationThreads";
import { useT3Capabilities } from "./useT3Capabilities";
import type { ConversationTaskSource } from "./useTaskReview";

export interface ConversationsPageProps {
  readonly route: ConversationsRoute;
  /** Active projects; archived projects are not shown. */
  readonly projects: readonly Project[];
  readonly isProjectsLoading: boolean;
  readonly taskSource: ConversationTaskSource;
  /** Reloads the projects after one was created from a conversation (#BIT-277). */
  readonly onProjectsChanged: () => Promise<void>;
}

/** Path of the list the route shows: all projects, or one project's conversations. */
function listHrefFor(route: ConversationsRoute): string {
  return route.name === "project_conversations"
    ? hrefFor({ name: "project_conversations", projectKey: route.projectKey })
    : hrefFor({ name: "conversations" });
}

function initialDraftFor(discussRef: string | undefined, resolveMention: MentionResolver | undefined): string {
  if (!discussRef) return "";
  const seed = readConversationTaskSeed(discussRef);
  if (seed) return buildTaskDiscussionPrompt(seed);
  const mention = resolveMention?.(discussRef);
  return buildTaskDiscussionPrompt({
    code: discussRef,
    title: mention?.title ?? "",
    description: "",
    ...(mention?.status ? { status: mention.status } : {}),
  });
}

/** Sentinel select value shown while the URL names a project key that no longer matches any project. */
const UNKNOWN_PROJECT_VALUE = "__missing__";

/**
 * The full-page Conversations screen (#BIT-272, #BIT-273, #BIT-274, #BIT-350): a filterable
 * conversation list with a project selector and pinned threads on top, the open conversation as
 * the only scrolling main column, and a collapsible details rail. On phones the list and the
 * conversation are separate screens, and the details rail becomes a sheet.
 */
export function ConversationsPage({ route, projects, isProjectsLoading, taskSource, onProjectsChanged }: ConversationsPageProps) {
  const locationHref = useLocationHref();
  const launch = parseConversationLaunchParams(locationHref);
  const resolveMention = useContext(TaskMentionsContext);

  const scopedProject =
    route.name === "project_conversations" ? findProjectByRouteKey(projects, route.projectKey) : undefined;
  const threadId = route.threadId;
  const threads = useConversationThreads(projects);
  const [isComposing, setIsComposing] = useState(false);
  const [isRailOpen, setIsRailOpen] = useState(true);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [filters, setFilters] = useState<ConversationFilters>(DEFAULT_CONVERSATION_FILTERS);
  // Tracks which URL a project filter belongs to so Browser Back to `/conversations` clears stale filters.
  const [projectFilterHref, setProjectFilterHref] = useState<string | null>(null);
  const [activeMessages, setActiveMessages] = useState<{
    readonly threadId: string;
    readonly messages: readonly T3ThreadMessage[];
  } | null>(null);
  const [composingProjectState, setComposingProjectState] = useState<{
    readonly panelKey: string;
    readonly project: Project | undefined;
  } | null>(null);

  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const rawProjectFilter =
    route.name === "project_conversations"
      ? "all"
      : projectFilterHref === null || projectFilterHref === locationHref
        ? filters.projectId
        : "all";
  const effectiveProjectId =
    rawProjectFilter === "all" || rawProjectFilter === NO_PROJECT_FILTER || projectsById.has(rawProjectFilter)
      ? rawProjectFilter
      : "all";
  const effectiveFilters: ConversationFilters =
    effectiveProjectId === filters.projectId ? filters : { ...filters, projectId: effectiveProjectId };

  const allRows: ConversationRow[] = sortConversations(threads.threads).flatMap((thread): ConversationRow[] => {
    if (route.name === "project_conversations") {
      if (!scopedProject || thread.projectId !== scopedProject.id) return [];
      return [{ thread, project: scopedProject }];
    }
    if (thread.projectId === undefined) {
      // Conversations without a project belong to the all-projects list only (#BIT-277).
      return [{ thread, project: undefined }];
    }
    const project = projectsById.get(thread.projectId);
    return project ? [{ thread, project }] : [];
  });
  const rows = filterConversationRows(allRows, effectiveFilters);
  const activeRow = threadId ? allRows.find((row) => row.thread.id === threadId) : undefined;
  const activeThread = activeRow?.thread;
  const activeProjectId = activeThread?.projectId;
  const capabilitiesTarget =
    activeProjectId !== undefined && threads.readyProjectIds.has(activeProjectId)
      ? { projectId: activeProjectId }
      : activeThread?.hostId !== undefined
        ? { hostId: activeThread.hostId }
        : undefined;
  const capabilities = useT3Capabilities(capabilitiesTarget);
  const activeLink = safeHttpUrl(activeThread?.link);

  const handleMessagesChange = useCallback(
    (loadedThreadId: string, messages: readonly T3ThreadMessage[]) => {
      setActiveMessages({ threadId: loadedThreadId, messages });
    },
    [],
  );
  const currentMessages =
    activeThread && activeMessages?.threadId === activeThread.id ? activeMessages.messages : undefined;
  const draftedTasks = activeThread ? tasksForConversation(taskSource.tasks, activeThread) : [];
  useConversationTaskSync(activeThread, currentMessages?.length ?? 0, taskSource.resyncTasks);

  // Opening a conversation marks it read; the dot returns only when the agent updates it again.
  useEffect(() => {
    if (activeThread) markConversationSeen(activeThread);
  }, [activeThread]);
  const seen: ConversationSeenMap = readConversationSeen();

  const isProjectMissing = route.name === "project_conversations" && !isProjectsLoading && !scopedProject;
  const scopedProjectReady = scopedProject !== undefined && threads.readyProjectIds.has(scopedProject.id);
  const selectedProject =
    route.name === "project_conversations"
      ? scopedProject
      : effectiveFilters.projectId !== "all" && effectiveFilters.projectId !== NO_PROJECT_FILTER
        ? projectsById.get(effectiveFilters.projectId)
        : undefined;
  const isNoProjectSelected = route.name === "conversations" && effectiveFilters.projectId === NO_PROJECT_FILTER;
  const selectedProjectValue =
    route.name === "project_conversations"
      ? (scopedProject?.id ?? (isProjectMissing ? UNKNOWN_PROJECT_VALUE : "all"))
      : effectiveFilters.projectId;

  const showNew = (isComposing || launch.isNew) && threadId === undefined;
  const showMain = showNew || threadId !== undefined;
  const listHref = listHrefFor(route);

  const panelKey = `${isNoProjectSelected ? NO_PROJECT_FILTER : (selectedProject?.id ?? "all")}:${launch.discussRef ?? ""}`;
  // A person's choice wins even when it is "no project" (#BIT-277).
  const composingProject =
    composingProjectState?.panelKey === panelKey
      ? composingProjectState.project
      : isNoProjectSelected
        ? undefined
        : (selectedProject ?? projects[0]);

  const initialDraft = initialDraftFor(launch.discussRef, resolveMention);

  const composingLinkedTasks: readonly ConversationLinkedTask[] =
    showNew && launch.discussRef
      ? resolveConversationLinkedTasks({
          pendingRef: launch.discussRef,
          resolveMention,
        })
      : [];

  const activeLinkedTasks: readonly ConversationLinkedTask[] = activeRow
    ? resolveConversationLinkedTasks({
        thread: activeRow.thread,
        messages: currentMessages,
        resolveMention,
      })
    : [];

  const railDetails: ConversationDetailsProps | undefined = activeRow
    ? {
        project: activeRow.project,
        thread: activeRow.thread,
        link: activeLink,
        linkedTasks: activeLinkedTasks,
        drafted: { tasks: draftedTasks, projects },
      }
    : showNew && composingProject && composingLinkedTasks.length > 0
      ? {
          project: composingProject,
          link: undefined,
          linkedTasks: composingLinkedTasks,
        }
      : undefined;

  function goToList() {
    setIsComposing(false);
    setIsSheetOpen(false);
    navigate(listHref);
  }

  function handleFiltersChange(next: ConversationFilters) {
    setFilters(next);
    if (next.projectId === "all") {
      setProjectFilterHref(null);
    }
  }

  function handleProjectSelect(nextValue: string) {
    if (nextValue === "all" || nextValue === NO_PROJECT_FILTER) {
      const targetHref = hrefFor({ name: "conversations" });
      const shouldNavigate =
        route.name === "project_conversations" ||
        launch.isNew ||
        (nextValue === NO_PROJECT_FILTER && activeThread?.projectId !== undefined) ||
        window.location.pathname.startsWith("/projects/");
      setFilters((prev) => ({ ...prev, projectId: nextValue }));
      setProjectFilterHref(nextValue === NO_PROJECT_FILTER ? (shouldNavigate ? targetHref : locationHref) : null);
      setIsComposing(false);
      if (shouldNavigate) {
        setIsSheetOpen(false);
        navigate(targetHref);
      }
      return;
    }

    const nextProject = projectsById.get(nextValue);
    if (!nextProject) return;

    const targetHref = hrefFor({ name: "project_conversations", projectKey: projectRouteKey(nextProject) });
    if (route.name === "project_conversations" && scopedProject?.id === nextProject.id && threadId === undefined && !showNew) {
      return;
    }

    setFilters((prev) => ({
      ...prev,
      projectId: route.name === "project_conversations" ? "all" : nextProject.id,
    }));
    setProjectFilterHref(route.name === "project_conversations" ? null : targetHref);
    setIsComposing(false);
    setIsSheetOpen(false);
    navigate(targetHref);
  }

  function handleCreated(thread: ProjectT3Thread, prompt: string) {
    const mentionedCodes = extractTaskMentions(prompt).map((item) => item.code);
    const linkedRefs = launch.discussRef ? [launch.discussRef, ...mentionedCodes] : mentionedCodes;
    recordConversationLinkedTasks(thread.id, linkedRefs);
    const project = thread.projectId === undefined ? undefined : projectsById.get(thread.projectId);
    threads.upsertThread(thread);
    setIsComposing(false);
    if (thread.projectId !== undefined && !project) return;
    navigate(conversationHref({ thread, project }));
  }

  async function handleProjectCreated({ project, thread }: { readonly project: Project; readonly thread: ProjectT3Thread }) {
    // The tasks were drafted on the server, so projects and tasks reload before the conversation moves.
    await Promise.all([onProjectsChanged(), taskSource.resyncTasks()]);
    threads.upsertThread(thread);
    navigate(conversationHref({ thread, project }));
  }

  async function handleUpdateThread(
    row: ConversationRow,
    patch: UpdateProjectT3ThreadInput,
  ): Promise<ProjectT3Thread> {
    const updated = await updateProjectT3Thread(
      row.project?.id,
      row.thread.threadId,
      patch,
      undefined,
      row.thread.hostId,
    );
    threads.upsertThread(updated);
    if (patch.archived === true && !effectiveFilters.showArchived && activeThread?.id === updated.id) {
      goToList();
    }
    return updated;
  }

  async function handleDistillThread(row: ConversationRow, archive: boolean): Promise<ProjectT3Thread> {
    const updated = await distillProjectT3Thread(
      row.project?.id,
      row.thread.threadId,
      { archive },
      undefined,
      row.thread.hostId,
    );
    threads.upsertThread(updated);
    return updated;
  }

  let emptyMessage = "No conversations yet. Start one with New conversation.";
  if (!threads.isConnected && !threads.isLoading) {
    emptyMessage = "Connect a T3 Code host in Settings to see conversations.";
  } else if (route.name === "project_conversations" && scopedProject && !scopedProjectReady) {
    emptyMessage = `Map "${scopedProject.name}" to a T3 project in Settings to start conversations.`;
  } else if (!threads.isLoading && threads.readyProjectIds.size === 0 && threads.ideasHostId === undefined) {
    emptyMessage = "Map a project to a T3 project in Settings to start conversations.";
  }

  function renderMain() {
    if (isProjectMissing) {
      return (
        <div role="alert" className="m-4 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2">
          No project matches <span className="font-mono font-semibold text-ink">{route.projectKey}</span>.{" "}
          <Link href={hrefFor({ name: "conversations" })} className="font-semibold text-accent-ink underline">
            Show all conversations
          </Link>
        </div>
      );
    }
    if (threads.loadError) {
      return (
        <p role="alert" className="m-4 text-sm text-danger">
          {threads.loadError}
        </p>
      );
    }
    if (!threads.isLoading && !threads.isConnected) {
      return (
        <div className="m-4 flex flex-wrap items-center justify-between gap-3 text-sm text-ink-2">
          <span>Connect a T3 Code host in Settings to use conversations.</span>
          <Link href={hrefFor({ name: "settings" })} className="text-sm font-semibold text-accent-ink underline">
            Open Settings
          </Link>
        </div>
      );
    }
    if (showNew) {
      return (
        <NewConversationPanel
          key={panelKey}
          projects={projects}
          defaultProjectId={isNoProjectSelected ? "" : selectedProject?.id}
          initialDraft={initialDraft}
          readyProjectIds={threads.readyProjectIds}
          ideasHostId={threads.ideasHostId}
          onCreated={handleCreated}
          onBack={goToList}
          onProjectChange={(nextProject) => {
            setComposingProjectState({ panelKey, project: nextProject });
          }}
          hasDetails={composingLinkedTasks.length > 0}
          isRailOpen={isRailOpen}
          onToggleRail={() => {
            setIsRailOpen((open) => !open);
          }}
          onOpenDetails={() => {
            setIsSheetOpen(true);
          }}
        />
      );
    }
    if (threadId !== undefined) {
      if (threads.isLoading) {
        return <p className="m-4 text-sm text-ink-3">Loading conversation…</p>;
      }
      if (!activeRow || !activeThread) {
        return (
          <p role="alert" className="m-4 text-sm text-ink-2">
            This conversation was not found. It may have been settled, or it belongs to another project.
          </p>
        );
      }
      return (
        <ConversationView
          key={activeThread.id}
          thread={activeThread}
          project={activeRow.project}
          tasks={draftedTasks}
          renderTaskGroup={(group) => <ConversationTaskGroup tasks={group} projects={projects} source={taskSource} />}
          capabilities={capabilities}
          onThreadUpdated={threads.upsertThread}
          onUpdateThread={(patch) => handleUpdateThread(activeRow, patch)}
          onDistill={activeRow.project ? (archive) => handleDistillThread(activeRow, archive) : undefined}
          onProjectCreated={handleProjectCreated}
          onMessagesChange={handleMessagesChange}
          onBack={goToList}
          isRailOpen={isRailOpen}
          onToggleRail={() => {
            setIsRailOpen((open) => !open);
          }}
          onOpenDetails={() => {
            setIsSheetOpen(true);
          }}
        />
      );
    }
    return (
      <div className="hidden flex-1 items-center justify-center p-6 text-center text-sm text-ink-3 md:flex">
        Pick a conversation, or start a new one.
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <aside
        aria-label="Conversation list"
        className={`${showMain ? "hidden md:flex" : "flex"} min-h-0 w-full shrink-0 flex-col border-rule bg-paper-2 md:w-72 md:border-r`}
      >
        <header className="flex shrink-0 flex-col gap-2 border-b border-rule px-4 py-3">
          <h1 className="m-0 font-display text-base font-bold text-ink">Conversations</h1>
          <div className="relative flex items-center">
            <FolderKanban
              size={13}
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 text-ink-3"
            />
            <select
              aria-label="Filter by project"
              value={selectedProjectValue}
              disabled={isProjectsLoading && projects.length === 0}
              onChange={(event) => {
                handleProjectSelect(event.target.value);
              }}
              className="w-full rounded-md border border-rule bg-paper py-1.5 pr-2.5 pl-7 text-xs font-medium text-ink focus-visible:outline-focus disabled:opacity-50"
            >
              {isProjectMissing && (
                <option value={UNKNOWN_PROJECT_VALUE} disabled>
                  {route.projectKey} (not found)
                </option>
              )}
              <option value="all">All projects</option>
              <option value={NO_PROJECT_FILTER}>No project</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.key ? `${project.key} \u00b7 ${project.name}` : project.name}
                </option>
              ))}
            </select>
          </div>
        </header>
        {threads.isLoading ? (
          <p className="m-0 p-3 text-xs text-ink-3">Loading conversations…</p>
        ) : (
          <ConversationList
            rows={rows}
            totalCount={allRows.length}
            filters={effectiveFilters}
            onFiltersChange={handleFiltersChange}
            activeThreadId={activeThread?.id}
            seen={seen}
            showProjectChip={route.name === "conversations"}
            isNewActive={showNew}
            onNew={() => {
              setIsComposing(true);
              if (threadId !== undefined || launch.discussRef !== undefined) {
                const nextHref = newConversationHref(selectedProject);
                if (isNoProjectSelected) {
                  setProjectFilterHref(nextHref);
                }
                navigate(nextHref);
              }
            }}
            onSelect={() => {
              setIsComposing(false);
            }}
            onUpdateThread={handleUpdateThread}
            emptyMessage={emptyMessage}
          />
        )}
      </aside>

      <section
        aria-label="Conversation"
        className={`${showMain ? "flex" : "hidden md:flex"} min-h-0 min-w-0 flex-1 flex-col`}
      >
        {renderMain()}
      </section>

      {railDetails && (
        <ConversationDetailsPanels
          details={railDetails}
          isRailOpen={isRailOpen}
          isSheetOpen={isSheetOpen}
          onCloseSheet={() => {
            setIsSheetOpen(false);
          }}
        />
      )}
    </div>
  );
}
