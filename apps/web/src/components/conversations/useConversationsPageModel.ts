import { useCallback, useContext, useEffect, useState } from "react";
import type {
  Project,
  ProjectT3Thread,
  T3ModelCapability,
  T3ThreadMessage,
  Task,
  UpdateProjectT3ThreadInput,
} from "@bitig/core";
import { TaskMentionsContext, type MentionResolver } from "../../domain/task-mentions";
import { navigate, useLocationHref, type ConversationsRoute } from "../../routing/router";
import type { ConversationDetailsProps } from "./ConversationDetails";
import {
  DEFAULT_CONVERSATION_FILTERS,
  findProjectByRouteKey,
  markConversationSeen,
  newConversationHref,
  parseConversationLaunchParams,
  readConversationSeen,
  type ConversationFilters,
  type ConversationRow,
  type ConversationSeenMap,
} from "./conversation-model";
import {
  buildRailDetails,
  deriveActiveThreadView,
  deriveComposingView,
  initialDraftFor,
  listHrefFor,
  resolveCapabilitiesTarget,
  resolveEffectiveFilters,
  resolveEmptyListMessage,
  resolveProjectSelection,
  type ProjectSelectionState,
} from "./conversation-page-helpers";
import { useConversationTaskSync } from "./useConversationTaskSync";
import { createConversationsPageActions } from "./useConversationsPageActions";
import { useConversationThreads, type ConversationThreadsState } from "./useConversationThreads";
import { useT3Capabilities } from "./useT3Capabilities";
import type { ConversationTaskSource } from "./useTaskReview";

interface ConversationsPageModelInput {
  readonly route: ConversationsRoute;
  readonly projects: readonly Project[];
  readonly isProjectsLoading: boolean;
  readonly taskSource: ConversationTaskSource;
  readonly onProjectsChanged: () => Promise<void>;
}

export interface ConversationsPageModel {
  readonly route: ConversationsRoute;
  readonly projects: readonly Project[];
  readonly isProjectsLoading: boolean;
  readonly taskSource: ConversationTaskSource;
  readonly threads: ConversationThreadsState;
  readonly rows: readonly ConversationRow[];
  readonly totalCount: number;
  readonly effectiveFilters: ConversationFilters;
  readonly activeRow: ConversationRow | undefined;
  readonly activeThread: ProjectT3Thread | undefined;
  readonly draftedTasks: readonly Task[];
  readonly capabilities: readonly T3ModelCapability[];
  readonly seen: ConversationSeenMap;
  readonly isProjectMissing: boolean;
  readonly selectedProject: Project | undefined;
  readonly isNoProjectSelected: boolean;
  readonly selectedProjectValue: string;
  readonly showNew: boolean;
  readonly showMain: boolean;
  readonly panelKey: string;
  readonly initialDraft: string;
  readonly hasComposingDetails: boolean;
  readonly railDetails: ConversationDetailsProps | undefined;
  readonly emptyMessage: string;
  readonly isRailOpen: boolean;
  readonly isSheetOpen: boolean;
  readonly toggleRail: () => void;
  readonly openSheet: () => void;
  readonly closeSheet: () => void;
  readonly setComposingProject: (project: Project | undefined) => void;
  readonly handleMessagesChange: (threadId: string, messages: readonly T3ThreadMessage[]) => void;
  readonly handleFiltersChange: (next: ConversationFilters) => void;
  readonly handleProjectSelect: (nextValue: string) => void;
  readonly handleStartNew: () => void;
  readonly handleSelectExisting: () => void;
  readonly goToList: () => void;
  readonly handleCreated: (thread: ProjectT3Thread, prompt: string) => void;
  readonly handleProjectCreated: (created: {
    readonly project: Project;
    readonly thread: ProjectT3Thread;
  }) => Promise<void>;
  readonly handleUpdateThread: (row: ConversationRow, patch: UpdateProjectT3ThreadInput) => Promise<ProjectT3Thread>;
  readonly handleDistillThread: (row: ConversationRow, archive: boolean) => Promise<ProjectT3Thread>;
}

function useConversationsUiState() {
  const [isComposing, setIsComposing] = useState(false);
  const [isRailOpen, setIsRailOpen] = useState(true);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [filters, setFilters] = useState<ConversationFilters>(DEFAULT_CONVERSATION_FILTERS);
  const [projectFilterHref, setProjectFilterHref] = useState<string | null>(null);
  const [activeMessages, setActiveMessages] = useState<{
    readonly threadId: string;
    readonly messages: readonly T3ThreadMessage[];
  } | null>(null);
  const [composingProjectState, setComposingProjectState] = useState<{
    readonly panelKey: string;
    readonly project: Project | undefined;
  } | null>(null);
  const handleMessagesChange = useCallback((loadedThreadId: string, messages: readonly T3ThreadMessage[]) => {
    setActiveMessages({ threadId: loadedThreadId, messages });
  }, []);

  return {
    isComposing,
    setIsComposing,
    isRailOpen,
    setIsRailOpen,
    isSheetOpen,
    setIsSheetOpen,
    filters,
    setFilters,
    projectFilterHref,
    setProjectFilterHref,
    activeMessages,
    handleMessagesChange,
    composingProjectState,
    setComposingProjectState,
  };
}

function createUiCallbacks(options: {
  readonly route: ConversationsRoute;
  readonly discussRef: string | undefined;
  readonly selection: ProjectSelectionState;
  readonly panelKey: string;
  readonly ui: ReturnType<typeof useConversationsUiState>;
}) {
  const { ui, selection } = options;
  return {
    toggleRail: () => {
      ui.setIsRailOpen((open) => !open);
    },
    openSheet: () => {
      ui.setIsSheetOpen(true);
    },
    closeSheet: () => {
      ui.setIsSheetOpen(false);
    },
    setComposingProject: (project: Project | undefined) => {
      ui.setComposingProjectState({ panelKey: options.panelKey, project });
    },
    handleMessagesChange: ui.handleMessagesChange,
    handleFiltersChange: (next: ConversationFilters) => {
      ui.setFilters(next);
      if (next.projectId === "all") ui.setProjectFilterHref(null);
    },
    handleStartNew: () => {
      ui.setIsComposing(true);
      if (options.route.threadId !== undefined || options.discussRef !== undefined) {
        const nextHref = newConversationHref(selection.selectedProject);
        if (selection.isNoProjectSelected) ui.setProjectFilterHref(nextHref);
        navigate(nextHref);
      }
    },
    handleSelectExisting: () => {
      ui.setIsComposing(false);
    },
  };
}

function deriveConversationsContext(options: {
  readonly input: ConversationsPageModelInput;
  readonly locationHref: string;
  readonly launch: ReturnType<typeof parseConversationLaunchParams>;
  readonly resolveMention: MentionResolver | undefined;
  readonly threads: ConversationThreadsState;
  readonly ui: ReturnType<typeof useConversationsUiState>;
}) {
  const { input, locationHref, launch, resolveMention, threads, ui } = options;
  const scopedProject =
    input.route.name === "project_conversations"
      ? findProjectByRouteKey(input.projects, input.route.projectKey)
      : undefined;
  const projectsById = new Map(input.projects.map((project) => [project.id, project]));
  const effectiveFilters = resolveEffectiveFilters({
    route: input.route,
    filters: ui.filters,
    projectFilterHref: ui.projectFilterHref,
    locationHref,
    projectsById,
  });
  const threadView = deriveActiveThreadView({
    route: input.route,
    scopedProject,
    threads: threads.threads,
    projectsById,
    effectiveFilters,
    activeMessages: ui.activeMessages,
    tasks: input.taskSource.tasks,
  });
  const selection = resolveProjectSelection({
    route: input.route,
    scopedProject,
    isProjectsLoading: input.isProjectsLoading,
    effectiveProjectId: effectiveFilters.projectId,
    projectsById,
  });
  const composingView = deriveComposingView({
    route: input.route,
    selection,
    isComposing: ui.isComposing,
    launch,
    resolveMention,
    projects: input.projects,
    composingState: ui.composingProjectState,
  });
  return { scopedProject, projectsById, effectiveFilters, threadView, selection, composingView };
}

interface AssemblePageModelOptions {
  readonly input: ConversationsPageModelInput;
  readonly locationHref: string;
  readonly launch: ReturnType<typeof parseConversationLaunchParams>;
  readonly resolveMention: MentionResolver | undefined;
  readonly threads: ConversationThreadsState;
  readonly ui: ReturnType<typeof useConversationsUiState>;
  readonly ctx: ReturnType<typeof deriveConversationsContext>;
  readonly capabilities: readonly T3ModelCapability[];
}

function buildPageActions(options: AssemblePageModelOptions) {
  const { input, locationHref, launch, threads, ui, ctx } = options;
  return createConversationsPageActions({
    route: input.route,
    scopedProject: ctx.scopedProject,
    projectsById: ctx.projectsById,
    threads,
    activeThread: ctx.threadView.activeThread,
    effectiveFilters: ctx.effectiveFilters,
    showNew: ctx.composingView.showNew,
    isLaunchNew: launch.isNew,
    discussRef: launch.discussRef,
    locationHref,
    listHref: listHrefFor(input.route),
    taskSource: input.taskSource,
    onProjectsChanged: input.onProjectsChanged,
    setFilters: ui.setFilters,
    setProjectFilterHref: ui.setProjectFilterHref,
    setIsComposing: ui.setIsComposing,
    setIsSheetOpen: ui.setIsSheetOpen,
  });
}

function assemblePageModel(options: AssemblePageModelOptions): ConversationsPageModel {
  const { input, launch, resolveMention, threads, ui, ctx, capabilities } = options;
  const railDetails = buildRailDetails({
    activeRow: ctx.threadView.activeRow,
    currentMessages: ctx.threadView.currentMessages,
    draftedTasks: ctx.threadView.draftedTasks,
    projects: input.projects,
    showNew: ctx.composingView.showNew,
    composingProject: ctx.composingView.composingProject,
    composingLinkedTasks: ctx.composingView.composingLinkedTasks,
    resolveMention,
  });
  return {
    route: input.route,
    projects: input.projects,
    isProjectsLoading: input.isProjectsLoading,
    taskSource: input.taskSource,
    threads,
    rows: ctx.threadView.rows,
    totalCount: ctx.threadView.allRows.length,
    effectiveFilters: ctx.effectiveFilters,
    activeRow: ctx.threadView.activeRow,
    activeThread: ctx.threadView.activeThread,
    draftedTasks: ctx.threadView.draftedTasks,
    capabilities,
    seen: readConversationSeen(),
    ...ctx.selection,
    showNew: ctx.composingView.showNew,
    showMain: ctx.composingView.showMain,
    panelKey: ctx.composingView.panelKey,
    initialDraft: initialDraftFor(launch.discussRef, resolveMention),
    hasComposingDetails: ctx.composingView.composingLinkedTasks.length > 0,
    railDetails,
    emptyMessage: resolveEmptyListMessage(input.route, ctx.scopedProject, threads),
    isRailOpen: ui.isRailOpen,
    isSheetOpen: ui.isSheetOpen,
    ...createUiCallbacks({
      route: input.route,
      discussRef: launch.discussRef,
      selection: ctx.selection,
      panelKey: ctx.composingView.panelKey,
      ui,
    }),
    ...buildPageActions(options),
  };
}

export function useConversationsPageModel(input: ConversationsPageModelInput): ConversationsPageModel {
  const locationHref = useLocationHref();
  const launch = parseConversationLaunchParams(locationHref);
  const resolveMention = useContext(TaskMentionsContext);
  const threads = useConversationThreads(input.projects);
  const ui = useConversationsUiState();
  const ctx = deriveConversationsContext({ input, locationHref, launch, resolveMention, threads, ui });
  const capabilities = useT3Capabilities(
    resolveCapabilitiesTarget(ctx.threadView.activeThread, threads.readyProjectIds),
  );

  useConversationTaskSync(
    ctx.threadView.activeThread,
    ctx.threadView.currentMessages?.length ?? 0,
    input.taskSource.resyncTasks,
  );
  useEffect(() => {
    if (ctx.threadView.activeThread) markConversationSeen(ctx.threadView.activeThread);
  }, [ctx.threadView.activeThread]);

  return assemblePageModel({ input, locationHref, launch, resolveMention, threads, ui, ctx, capabilities });
}
