import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import { ConversationTaskGroup } from "./ConversationTaskGroup";
import { ConversationTaskProposal } from "./ConversationTaskProposal";
import { ConversationView } from "./ConversationView";
import { NewConversationPanel } from "./NewConversationPanel";
import type { ConversationsPageModel } from "./useConversationsPageModel";

function MissingProjectAlert({ projectKey }: { readonly projectKey: string }) {
  return (
    <div role="alert" className="m-4 rounded-md border border-rule bg-paper-2 p-4 text-sm text-ink-2">
      No project matches <span className="font-mono font-semibold text-ink">{projectKey}</span>.{" "}
      <Link href={hrefFor({ name: "conversations" })} className="font-semibold text-accent-ink underline">
        Show all conversations
      </Link>
    </div>
  );
}

function DisconnectedNotice() {
  return (
    <div className="m-4 flex flex-wrap items-center justify-between gap-3 text-sm text-ink-2">
      <span>Connect a T3 Code host in Settings to use conversations.</span>
      <Link href={hrefFor({ name: "settings" })} className="text-sm font-semibold text-accent-ink underline">
        Open Settings
      </Link>
    </div>
  );
}

function ActiveThreadPane({ model }: { readonly model: ConversationsPageModel }) {
  if (model.threads.isLoading) {
    return <p className="m-4 text-sm text-ink-3">Loading conversation{"\u2026"}</p>;
  }
  const { activeRow, activeThread } = model;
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
      tasks={model.draftedTasks}
      renderTaskGroup={(group) => (
        <ConversationTaskGroup tasks={group} projects={model.projects} source={model.taskSource} />
      )}
      capabilities={model.capabilities}
      onThreadUpdated={model.threads.upsertThread}
      onUpdateThread={(patch) => model.handleUpdateThread(activeRow, patch)}
      onDistill={activeRow.project ? (archive) => model.handleDistillThread(activeRow, archive) : undefined}
      taskProposal={
        activeRow.project && (
          <ConversationTaskProposal
            thread={activeThread}
            project={activeRow.project}
            tasks={model.taskSource.tasks}
            onCreate={(distilledAt) => model.handleCreateTaskDrafts(activeRow, distilledAt)}
          />
        )
      }
      onProjectCreated={model.handleProjectCreated}
      onMessagesChange={model.handleMessagesChange}
      onBack={model.goToList}
      isRailOpen={model.isRailOpen}
      onToggleRail={model.toggleRail}
      onOpenDetails={model.openSheet}
    />
  );
}

function renderMainContent(model: ConversationsPageModel) {
  if (model.isProjectMissing && model.route.name === "project_conversations") {
    return <MissingProjectAlert projectKey={model.route.projectKey} />;
  }
  if (model.threads.loadError) {
    return (
      <p role="alert" className="m-4 text-sm text-danger">
        {model.threads.loadError}
      </p>
    );
  }
  if (!model.threads.isLoading && !model.threads.isConnected) {
    return <DisconnectedNotice />;
  }
  if (model.showNew) {
    return (
      <NewConversationPanel
        key={model.panelKey}
        projects={model.projects}
        defaultProjectId={model.isNoProjectSelected ? "" : model.selectedProject?.id}
        initialDraft={model.initialDraft}
        readyProjectIds={model.threads.readyProjectIds}
        ideasHostId={model.threads.ideasHostId}
        onCreated={model.handleCreated}
        onBack={model.goToList}
        onProjectChange={model.setComposingProject}
        hasDetails={model.hasComposingDetails}
        isRailOpen={model.isRailOpen}
        onToggleRail={model.toggleRail}
        onOpenDetails={model.openSheet}
      />
    );
  }
  if (model.route.threadId !== undefined) {
    return <ActiveThreadPane model={model} />;
  }
  return (
    <div className="hidden flex-1 items-center justify-center p-6 text-center text-sm text-ink-3 md:flex">
      Pick a conversation, or start a new one.
    </div>
  );
}

export function ConversationsMainPane({ model }: { readonly model: ConversationsPageModel }) {
  return (
    <section
      aria-label="Conversation"
      className={`${model.showMain ? "flex" : "hidden md:flex"} min-h-0 min-w-0 flex-1 flex-col`}
    >
      {renderMainContent(model)}
    </section>
  );
}
