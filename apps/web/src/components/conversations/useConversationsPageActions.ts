import type { Dispatch, SetStateAction } from "react";
import { extractTaskMentions, type Project, type ProjectT3Thread, type UpdateProjectT3ThreadInput } from "@bitig/core";
import { hrefFor, navigate, type ConversationsRoute } from "../../routing/router";
import { createT3TaskDrafts, distillProjectT3Thread, updateProjectT3Thread } from "../../services/t3";
import {
  conversationHref,
  NO_PROJECT_FILTER,
  projectRouteKey,
  recordConversationLinkedTasks,
  type ConversationFilters,
  type ConversationRow,
} from "./conversation-model";
import type { ConversationThreadsState } from "./useConversationThreads";
import type { ConversationTaskSource } from "./useTaskReview";

export interface PageActionContext {
  readonly route: ConversationsRoute;
  readonly scopedProject: Project | undefined;
  readonly projectsById: ReadonlyMap<string, Project>;
  readonly threads: ConversationThreadsState;
  readonly activeThread: ProjectT3Thread | undefined;
  readonly effectiveFilters: ConversationFilters;
  readonly showNew: boolean;
  readonly isLaunchNew: boolean;
  readonly discussRef: string | undefined;
  readonly locationHref: string;
  readonly listHref: string;
  readonly taskSource: ConversationTaskSource;
  readonly onProjectsChanged: () => Promise<void>;
  readonly setFilters: Dispatch<SetStateAction<ConversationFilters>>;
  readonly setProjectFilterHref: Dispatch<SetStateAction<string | null>>;
  readonly setIsComposing: Dispatch<SetStateAction<boolean>>;
  readonly setIsSheetOpen: Dispatch<SetStateAction<boolean>>;
}

function shouldNavigateToAllConversations(nextValue: string, ctx: PageActionContext): boolean {
  return (
    ctx.route.name === "project_conversations" ||
    ctx.isLaunchNew ||
    (nextValue === NO_PROJECT_FILTER && ctx.activeThread?.projectId !== undefined) ||
    window.location.pathname.startsWith("/projects/")
  );
}

function selectGlobalProjectFilter(nextValue: string, ctx: PageActionContext): void {
  const targetHref = hrefFor({ name: "conversations" });
  const shouldNavigate = shouldNavigateToAllConversations(nextValue, ctx);
  ctx.setFilters((prev) => ({ ...prev, projectId: nextValue }));
  const nextFilterHref = nextValue === NO_PROJECT_FILTER ? (shouldNavigate ? targetHref : ctx.locationHref) : null;
  ctx.setProjectFilterHref(nextFilterHref);
  ctx.setIsComposing(false);
  if (shouldNavigate) {
    ctx.setIsSheetOpen(false);
    navigate(targetHref);
  }
}

function selectScopedProjectFilter(nextProject: Project, ctx: PageActionContext): void {
  const isAlreadyOnProjectList =
    ctx.route.name === "project_conversations" &&
    ctx.scopedProject?.id === nextProject.id &&
    ctx.route.threadId === undefined &&
    !ctx.showNew;
  if (isAlreadyOnProjectList) return;

  const targetHref = hrefFor({ name: "project_conversations", projectKey: projectRouteKey(nextProject) });
  const isScoped = ctx.route.name === "project_conversations";
  ctx.setFilters((prev) => ({ ...prev, projectId: isScoped ? "all" : nextProject.id }));
  ctx.setProjectFilterHref(isScoped ? null : targetHref);
  ctx.setIsComposing(false);
  ctx.setIsSheetOpen(false);
  navigate(targetHref);
}

function handleProjectSelectWithContext(nextValue: string, ctx: PageActionContext): void {
  if (nextValue === "all" || nextValue === NO_PROJECT_FILTER) {
    selectGlobalProjectFilter(nextValue, ctx);
    return;
  }
  const nextProject = ctx.projectsById.get(nextValue);
  if (nextProject) selectScopedProjectFilter(nextProject, ctx);
}

function handleCreatedWithContext(thread: ProjectT3Thread, prompt: string, ctx: PageActionContext): void {
  const mentionedCodes = extractTaskMentions(prompt).map((item) => item.code);
  const linkedRefs = ctx.discussRef ? [ctx.discussRef, ...mentionedCodes] : mentionedCodes;
  recordConversationLinkedTasks(thread.id, linkedRefs);
  const project = thread.projectId === undefined ? undefined : ctx.projectsById.get(thread.projectId);
  ctx.threads.upsertThread(thread);
  ctx.setIsComposing(false);
  if (thread.projectId !== undefined && !project) return;
  navigate(conversationHref({ thread, project }));
}

export function createConversationsPageActions(ctx: PageActionContext) {
  function goToList() {
    ctx.setIsComposing(false);
    ctx.setIsSheetOpen(false);
    navigate(ctx.listHref);
  }

  async function handleUpdateThread(row: ConversationRow, patch: UpdateProjectT3ThreadInput): Promise<ProjectT3Thread> {
    const updated = await updateProjectT3Thread(row.project?.id, row.thread.threadId, patch, {
      hostId: row.thread.hostId,
    });
    ctx.threads.upsertThread(updated);
    if (patch.archived === true && !ctx.effectiveFilters.showArchived && ctx.activeThread?.id === updated.id) {
      goToList();
    }
    return updated;
  }

  async function handleDistillThread(row: ConversationRow, archive: boolean): Promise<ProjectT3Thread> {
    const updated = await distillProjectT3Thread(
      row.project?.id,
      row.thread.threadId,
      { archive },
      { hostId: row.thread.hostId },
    );
    ctx.threads.upsertThread(updated);
    return updated;
  }

  async function handleCreateTaskDrafts(row: ConversationRow, distilledAt: string): Promise<void> {
    const { thread } = row;
    ctx.threads.upsertThread(
      await createT3TaskDrafts(row.project?.id, thread.threadId, { distilledAt }, { hostId: thread.hostId }),
    );
  }

  return {
    goToList,
    handleProjectSelect: (nextValue: string) => {
      handleProjectSelectWithContext(nextValue, ctx);
    },
    handleCreated: (thread: ProjectT3Thread, prompt: string) => {
      handleCreatedWithContext(thread, prompt, ctx);
    },
    handleProjectCreated: async (created: { readonly project: Project; readonly thread: ProjectT3Thread }) => {
      await Promise.all([ctx.onProjectsChanged(), ctx.taskSource.resyncTasks()]);
      ctx.threads.upsertThread(created.thread);
      navigate(conversationHref(created));
    },
    handleUpdateThread,
    handleDistillThread,
    handleCreateTaskDrafts,
  };
}
