import { FolderKanban } from "lucide-react";
import { ConversationList } from "./ConversationList";
import { NO_PROJECT_FILTER } from "./conversation-model";
import { UNKNOWN_PROJECT_VALUE } from "./conversation-page-helpers";
import type { ConversationsPageModel } from "./useConversationsPageModel";

function ProjectFilterSelect({ model }: { readonly model: ConversationsPageModel }) {
  const missingProjectKey = model.route.name === "project_conversations" ? model.route.projectKey : "";

  return (
    <div className="relative flex items-center">
      <FolderKanban size={13} aria-hidden="true" className="pointer-events-none absolute left-2.5 text-ink-3" />
      <select
        aria-label="Filter by project"
        value={model.selectedProjectValue}
        disabled={model.isProjectsLoading && model.projects.length === 0}
        onChange={(event) => {
          model.handleProjectSelect(event.target.value);
        }}
        className="w-full rounded-md border border-rule bg-paper py-1.5 pr-2.5 pl-7 text-xs font-medium text-ink focus-visible:outline-focus disabled:opacity-50"
      >
        {model.isProjectMissing && (
          <option value={UNKNOWN_PROJECT_VALUE} disabled>
            {missingProjectKey} (not found)
          </option>
        )}
        <option value="all">All projects</option>
        <option value={NO_PROJECT_FILTER}>No project</option>
        {model.projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.key ? `${project.key} \u00b7 ${project.name}` : project.name}
          </option>
        ))}
      </select>
    </div>
  );
}

export function ConversationsSidebar({ model }: { readonly model: ConversationsPageModel }) {
  return (
    <aside
      aria-label="Conversation list"
      className={`${model.showMain ? "hidden md:flex" : "flex"} min-h-0 w-full shrink-0 flex-col border-rule bg-paper-2 md:w-72 md:border-r`}
    >
      <header className="flex shrink-0 flex-col gap-2 border-b border-rule px-4 py-3">
        <h1 className="m-0 font-display text-base font-bold text-ink">Conversations</h1>
        <ProjectFilterSelect model={model} />
      </header>
      {model.threads.isLoading ? (
        <p className="m-0 p-3 text-xs text-ink-3">Loading conversations{"\u2026"}</p>
      ) : (
        <ConversationList
          rows={model.rows}
          totalCount={model.totalCount}
          filters={model.effectiveFilters}
          onFiltersChange={model.handleFiltersChange}
          activeThreadId={model.activeThread?.id}
          seen={model.seen}
          showProjectChip={model.route.name === "conversations"}
          isNewActive={model.showNew}
          onNew={model.handleStartNew}
          onSelect={model.handleSelectExisting}
          onUpdateThread={model.handleUpdateThread}
          emptyMessage={model.emptyMessage}
        />
      )}
    </aside>
  );
}
