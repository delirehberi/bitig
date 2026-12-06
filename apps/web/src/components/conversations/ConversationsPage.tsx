import { useEffect, useState } from "react";
import { X } from "lucide-react";
import type { Project, ProjectT3Thread, UpdateProjectT3ThreadInput } from "@bitig/core";
import { Link } from "../../routing/Link";
import { hrefFor, navigate, type ConversationsRoute } from "../../routing/router";
import { updateProjectT3Thread } from "../../services/t3";
import { ConversationDetails } from "./ConversationDetails";
import { ConversationList } from "./ConversationList";
import { ConversationView } from "./ConversationView";
import { NewConversationPanel } from "./NewConversationPanel";
import {
  DEFAULT_CONVERSATION_FILTERS,
  filterConversationRows,
  findProjectByRouteKey,
  markConversationSeen,
  projectRouteKey,
  readConversationSeen,
  safeHttpUrl,
  sortConversations,
  type ConversationFilters,
  type ConversationRow,
  type ConversationSeenMap,
} from "./conversation-model";
import { useConversationThreads } from "./useConversationThreads";
import { useT3Capabilities } from "./useT3Capabilities";

const ICON_SIZE = 14;

export interface ConversationsPageProps {
  readonly route: ConversationsRoute;
  /** Active projects; archived projects are not shown. */
  readonly projects: readonly Project[];
  readonly isProjectsLoading: boolean;
}

/** Path of the list the route shows: all projects, or one project's conversations. */
function listHrefFor(route: ConversationsRoute): string {
  return route.name === "project_conversations"
    ? hrefFor({ name: "project_conversations", projectKey: route.projectKey })
    : hrefFor({ name: "conversations" });
}

/**
 * The full-page Conversations screen (#BIT-272, #BIT-273): a filterable conversation list with pinned
 * threads on top, the open conversation as the only scrolling main column, and a collapsible details
 * rail. On phones the list and the conversation are separate screens, and the details rail becomes a sheet.
 */
export function ConversationsPage({ route, projects, isProjectsLoading }: ConversationsPageProps) {
  const scopedProject =
    route.name === "project_conversations" ? findProjectByRouteKey(projects, route.projectKey) : undefined;
  const threadId = route.name === "project_conversations" ? route.threadId : undefined;
  const threads = useConversationThreads(route.name === "project_conversations" ? (scopedProject ? [scopedProject] : []) : projects);
  const [isComposing, setIsComposing] = useState(false);
  const [isRailOpen, setIsRailOpen] = useState(true);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [filters, setFilters] = useState<ConversationFilters>(DEFAULT_CONVERSATION_FILTERS);

  const effectiveFilters: ConversationFilters =
    route.name === "project_conversations" && filters.projectId !== "all"
      ? { ...filters, projectId: "all" }
      : filters;

  const projectsById = new Map(projects.map((project) => [project.id, project]));
  const allRows: ConversationRow[] = sortConversations(threads.threads).flatMap((thread) => {
    const project = projectsById.get(thread.projectId);
    return project ? [{ thread, project }] : [];
  });
  const rows = filterConversationRows(allRows, effectiveFilters);
  const activeRow = threadId ? allRows.find((row) => row.thread.id === threadId) : undefined;
  const activeThread = activeRow?.thread;
  const capabilities = useT3Capabilities(activeThread?.projectId);
  const activeLink = safeHttpUrl(activeThread?.link);

  // Opening a conversation marks it read; the dot returns only when the agent updates it again.
  useEffect(() => {
    if (activeThread) markConversationSeen(activeThread);
  }, [activeThread]);
  const seen: ConversationSeenMap = readConversationSeen();

  const showNew = isComposing && threadId === undefined;
  const showMain = showNew || threadId !== undefined;
  const listHref = listHrefFor(route);

  function goToList() {
    setIsComposing(false);
    setIsSheetOpen(false);
    navigate(listHref);
  }

  function handleCreated(thread: ProjectT3Thread) {
    const project = projectsById.get(thread.projectId);
    threads.upsertThread(thread);
    setIsComposing(false);
    if (!project) return;
    navigate(hrefFor({ name: "project_conversations", projectKey: projectRouteKey(project), threadId: thread.id }));
  }

  async function handleUpdateThread(
    row: ConversationRow,
    patch: UpdateProjectT3ThreadInput,
  ): Promise<ProjectT3Thread> {
    const updated = await updateProjectT3Thread(
      row.project.id,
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

  const isProjectMissing = route.name === "project_conversations" && !isProjectsLoading && !scopedProject;
  const scopedProjectReady = scopedProject !== undefined && threads.readyProjectIds.has(scopedProject.id);

  let emptyMessage = "No conversations yet. Start one with New conversation.";
  if (!threads.isConnected && !threads.isLoading) {
    emptyMessage = "Connect a T3 Code host in Settings to see conversations.";
  } else if (route.name === "project_conversations" && scopedProject && !scopedProjectReady) {
    emptyMessage = `Map "${scopedProject.name}" to a T3 project in Settings to start conversations.`;
  } else if (!threads.isLoading && threads.readyProjectIds.size === 0) {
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
          projects={projects}
          defaultProjectId={scopedProject?.id}
          readyProjectIds={threads.readyProjectIds}
          onCreated={handleCreated}
          onBack={goToList}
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
          capabilities={capabilities}
          onThreadUpdated={threads.upsertThread}
          onUpdateThread={(patch) => handleUpdateThread(activeRow, patch)}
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
        <header className="flex shrink-0 flex-col gap-0.5 border-b border-rule px-4 py-3">
          <h1 className="m-0 font-display text-base font-bold text-ink">Conversations</h1>
          <p className="m-0 text-2xs text-ink-3">{scopedProject ? scopedProject.name : "All projects"}</p>
        </header>
        {threads.isLoading ? (
          <p className="m-0 p-3 text-xs text-ink-3">Loading conversations…</p>
        ) : (
          <ConversationList
            rows={rows}
            totalCount={allRows.length}
            projects={projects}
            filters={effectiveFilters}
            onFiltersChange={setFilters}
            activeThreadId={activeThread?.id}
            seen={seen}
            showProjectChip={route.name === "conversations"}
            isNewActive={showNew}
            onNew={() => {
              setIsComposing(true);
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

      {activeRow && isRailOpen && (
        <aside
          aria-label="Conversation details"
          className="hidden min-h-0 w-72 shrink-0 flex-col overflow-y-auto border-l border-rule bg-paper-2 p-4 md:flex"
        >
          <ConversationDetails project={activeRow.project} thread={activeRow.thread} link={activeLink} />
        </aside>
      )}

      {activeRow && isSheetOpen && (
        <aside
          aria-label="Conversation details"
          className="fixed inset-x-0 bottom-0 z-40 flex max-h-[75dvh] flex-col overflow-y-auto rounded-t-lg border-t border-rule bg-paper p-4 shadow-lg md:hidden"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-3">Details</span>
            <button
              type="button"
              onClick={() => {
                setIsSheetOpen(false);
              }}
              aria-label="Close conversation details"
              className="rounded-md p-1 text-ink-3 hover:text-ink"
            >
              <X size={ICON_SIZE} aria-hidden="true" />
            </button>
          </div>
          <ConversationDetails project={activeRow.project} thread={activeRow.thread} link={activeLink} />
        </aside>
      )}
    </div>
  );
}
