import type { Project, ProjectT3Thread, T3ThreadMessage, Task } from "@bitig/core";
import type { MentionResolver } from "../../domain/task-mentions";
import { hrefFor, type ConversationsRoute } from "../../routing/router";
import type { ConversationDetailsProps } from "./ConversationDetails";
import {
  buildTaskDiscussionPrompt,
  filterConversationRows,
  NO_PROJECT_FILTER,
  readConversationTaskSeed,
  resolveConversationLinkedTasks,
  safeHttpUrl,
  sortConversations,
  type ConversationFilters,
  type ConversationLinkedTask,
  type ConversationRow,
} from "./conversation-model";
import { tasksForConversation } from "./conversation-tasks";
import type { ConversationThreadsState } from "./useConversationThreads";
import type { CapabilitiesTarget } from "./useT3Capabilities";

/** Sentinel select value shown while the URL names a project key that no longer matches any project. */
export const UNKNOWN_PROJECT_VALUE = "__missing__";

/** Path of the list the route shows: all projects, or one project's conversations. */
export function listHrefFor(route: ConversationsRoute): string {
  return route.name === "project_conversations"
    ? hrefFor({ name: "project_conversations", projectKey: route.projectKey })
    : hrefFor({ name: "conversations" });
}

export function initialDraftFor(discussRef: string | undefined, resolveMention: MentionResolver | undefined): string {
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

export function resolveEffectiveFilters(options: {
  readonly route: ConversationsRoute;
  readonly filters: ConversationFilters;
  readonly projectFilterHref: string | null;
  readonly locationHref: string;
  readonly projectsById: ReadonlyMap<string, Project>;
}): ConversationFilters {
  const { route, filters, projectFilterHref, locationHref, projectsById } = options;
  const isFilterCurrent = projectFilterHref === null || projectFilterHref === locationHref;
  const rawProjectFilter = route.name === "project_conversations" || !isFilterCurrent ? "all" : filters.projectId;
  const isValidProject =
    rawProjectFilter === "all" || rawProjectFilter === NO_PROJECT_FILTER || projectsById.has(rawProjectFilter);
  const effectiveProjectId = isValidProject ? rawProjectFilter : "all";
  return effectiveProjectId === filters.projectId ? filters : { ...filters, projectId: effectiveProjectId };
}

function buildAllConversationRows(
  route: ConversationsRoute,
  scopedProject: Project | undefined,
  threads: readonly ProjectT3Thread[],
  projectsById: ReadonlyMap<string, Project>,
): ConversationRow[] {
  return sortConversations(threads).flatMap((thread): ConversationRow[] => {
    if (route.name === "project_conversations") {
      return scopedProject && thread.projectId === scopedProject.id ? [{ thread, project: scopedProject }] : [];
    }
    if (thread.projectId === undefined) {
      // Conversations without a project belong to the all-projects list only (#BIT-277).
      return [{ thread, project: undefined }];
    }
    const project = projectsById.get(thread.projectId);
    return project ? [{ thread, project }] : [];
  });
}

export function deriveActiveThreadView(options: {
  readonly route: ConversationsRoute;
  readonly scopedProject: Project | undefined;
  readonly threads: readonly ProjectT3Thread[];
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly effectiveFilters: ConversationFilters;
  readonly activeMessages: { readonly threadId: string; readonly messages: readonly T3ThreadMessage[] } | null;
  readonly tasks: readonly Task[];
}) {
  const allRows = buildAllConversationRows(options.route, options.scopedProject, options.threads, options.projectsById);
  const activeRow = options.route.threadId
    ? allRows.find((row) => row.thread.id === options.route.threadId)
    : undefined;
  const activeThread = activeRow?.thread;
  const currentMessages =
    activeThread && options.activeMessages?.threadId === activeThread.id ? options.activeMessages.messages : undefined;
  const draftedTasks = activeThread ? tasksForConversation(options.tasks, activeThread) : [];
  return {
    allRows,
    rows: filterConversationRows(allRows, options.effectiveFilters),
    activeRow,
    activeThread,
    currentMessages,
    draftedTasks,
  };
}

function resolveComposingProject(options: {
  readonly composingState: { readonly panelKey: string; readonly project: Project | undefined } | null;
  readonly panelKey: string;
  readonly isNoProjectSelected: boolean;
  readonly selectedProject: Project | undefined;
  readonly projects: readonly Project[];
}): Project | undefined {
  if (options.composingState?.panelKey === options.panelKey) {
    return options.composingState.project;
  }
  return options.isNoProjectSelected ? undefined : (options.selectedProject ?? options.projects[0]);
}

export function deriveComposingView(options: {
  readonly route: ConversationsRoute;
  readonly selection: ProjectSelectionState;
  readonly isComposing: boolean;
  readonly launch: { readonly isNew: boolean; readonly discussRef: string | undefined };
  readonly resolveMention: MentionResolver | undefined;
  readonly projects: readonly Project[];
  readonly composingState: { readonly panelKey: string; readonly project: Project | undefined } | null;
}) {
  const showNew = (options.isComposing || options.launch.isNew) && options.route.threadId === undefined;
  const panelProject = options.selection.isNoProjectSelected
    ? NO_PROJECT_FILTER
    : (options.selection.selectedProject?.id ?? "all");
  const panelKey = `${panelProject}:${options.launch.discussRef ?? ""}`;
  const composingProject = resolveComposingProject({
    composingState: options.composingState,
    panelKey,
    isNoProjectSelected: options.selection.isNoProjectSelected,
    selectedProject: options.selection.selectedProject,
    projects: options.projects,
  });
  const composingLinkedTasks =
    showNew && options.launch.discussRef
      ? resolveConversationLinkedTasks({
          pendingRef: options.launch.discussRef,
          resolveMention: options.resolveMention,
        })
      : [];
  return {
    showNew,
    showMain: showNew || options.route.threadId !== undefined,
    panelKey,
    composingProject,
    composingLinkedTasks,
  };
}

export function resolveCapabilitiesTarget(
  activeThread: ProjectT3Thread | undefined,
  readyProjectIds: ReadonlySet<string>,
): CapabilitiesTarget | undefined {
  const activeProjectId = activeThread?.projectId;
  if (activeProjectId !== undefined && readyProjectIds.has(activeProjectId)) {
    return { projectId: activeProjectId };
  }
  if (activeThread?.hostId !== undefined) {
    return { hostId: activeThread.hostId };
  }
  return undefined;
}

export interface ProjectSelectionState {
  readonly isProjectMissing: boolean;
  readonly selectedProject: Project | undefined;
  readonly isNoProjectSelected: boolean;
  readonly selectedProjectValue: string;
}

export function resolveProjectSelection(options: {
  readonly route: ConversationsRoute;
  readonly scopedProject: Project | undefined;
  readonly isProjectsLoading: boolean;
  readonly effectiveProjectId: string;
  readonly projectsById: ReadonlyMap<string, Project>;
}): ProjectSelectionState {
  const { route, scopedProject, isProjectsLoading, effectiveProjectId, projectsById } = options;
  const isProjectMissing = route.name === "project_conversations" && !isProjectsLoading && !scopedProject;
  if (route.name === "project_conversations") {
    return {
      isProjectMissing,
      selectedProject: scopedProject,
      isNoProjectSelected: false,
      selectedProjectValue: scopedProject?.id ?? (isProjectMissing ? UNKNOWN_PROJECT_VALUE : "all"),
    };
  }
  const isSpecific = effectiveProjectId !== "all" && effectiveProjectId !== NO_PROJECT_FILTER;
  return {
    isProjectMissing: false,
    selectedProject: isSpecific ? projectsById.get(effectiveProjectId) : undefined,
    isNoProjectSelected: effectiveProjectId === NO_PROJECT_FILTER,
    selectedProjectValue: effectiveProjectId,
  };
}

export function buildRailDetails(options: {
  readonly activeRow: ConversationRow | undefined;
  readonly currentMessages: readonly T3ThreadMessage[] | undefined;
  readonly draftedTasks: readonly Task[];
  readonly projects: readonly Project[];
  readonly showNew: boolean;
  readonly composingProject: Project | undefined;
  readonly composingLinkedTasks: readonly ConversationLinkedTask[];
  readonly resolveMention: MentionResolver | undefined;
}): ConversationDetailsProps | undefined {
  if (options.activeRow) {
    return {
      project: options.activeRow.project,
      thread: options.activeRow.thread,
      link: safeHttpUrl(options.activeRow.thread.link),
      linkedTasks: resolveConversationLinkedTasks({
        thread: options.activeRow.thread,
        messages: options.currentMessages,
        resolveMention: options.resolveMention,
      }),
      drafted: { tasks: options.draftedTasks, projects: options.projects },
    };
  }
  if (options.showNew && options.composingProject && options.composingLinkedTasks.length > 0) {
    return {
      project: options.composingProject,
      link: undefined,
      linkedTasks: options.composingLinkedTasks,
    };
  }
  return undefined;
}

export function resolveEmptyListMessage(
  route: ConversationsRoute,
  scopedProject: Project | undefined,
  threads: ConversationThreadsState,
): string {
  if (!threads.isConnected && !threads.isLoading) {
    return "Connect a T3 Code host in Settings to see conversations.";
  }
  if (route.name === "project_conversations" && scopedProject && !threads.readyProjectIds.has(scopedProject.id)) {
    return `Map "${scopedProject.name}" to a T3 project in Settings to start conversations.`;
  }
  if (!threads.isLoading && threads.readyProjectIds.size === 0 && threads.ideasHostId === undefined) {
    return "Map a project to a T3 project in Settings to start conversations.";
  }
  return "No conversations yet. Start one with New conversation.";
}
