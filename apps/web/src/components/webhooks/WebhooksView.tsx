import type { CreateWebhookInput, Project, UpdateWebhookInput, Webhook, WebhookProvider } from "@bitig/core";
import { Plus } from "lucide-react";
import { useState } from "react";
import { DeleteWebhookDialog } from "./DeleteWebhookDialog";
import { WebhookCard } from "./WebhookCard";
import { WebhookModal } from "./WebhookModal";
import { WebhooksEmptyState, WebhooksFilterBar } from "./WebhooksFilterAndEmpty";

interface WebhooksViewProps {
  readonly webhooks: Webhook[];
  readonly projects: Project[];
  readonly isLoading: boolean;
  readonly error: string | null;
  readonly selectedProjectId?: string | undefined;
  readonly onSelectProjectFilter: (projectId: string | undefined) => void;
  readonly onOpenProjectTasks: (projectId: string) => void;
  readonly onCreateWebhook: (input: CreateWebhookInput) => Promise<Webhook>;
  readonly onUpdateWebhook: (id: string, patch: UpdateWebhookInput) => Promise<Webhook>;
  readonly onDeleteWebhook: (id: string) => Promise<void>;
  readonly searchQuery: string;
}

const ICON_SIZE = 16;

function filterWebhooksList(options: {
  readonly webhooks: readonly Webhook[];
  readonly selectedProjectId: string | undefined;
  readonly providerFilter: WebhookProvider | "";
  readonly searchQuery: string;
  readonly projectMap: ReadonlyMap<string, Project>;
}): Webhook[] {
  const { webhooks, selectedProjectId, providerFilter, searchQuery, projectMap } = options;
  const q = searchQuery.toLowerCase();
  return webhooks.filter((w) => {
    if (selectedProjectId && w.projectId !== selectedProjectId) return false;
    if (providerFilter && w.provider !== providerFilter) return false;
    if (!q) return true;
    const projectName = projectMap.get(w.projectId)?.name.toLowerCase() ?? "";
    return w.name.toLowerCase().includes(q) || w.provider.toLowerCase().includes(q) || projectName.includes(q);
  });
}

interface GridProps {
  readonly webhooks: readonly Webhook[];
  readonly projectMap: ReadonlyMap<string, Project>;
  readonly showProjectBadge: boolean;
  readonly onEdit: (w: Webhook) => void;
  readonly onDelete: (w: Webhook) => void;
  readonly onUpdateWebhook: (id: string, patch: UpdateWebhookInput) => Promise<Webhook>;
  readonly onOpenProjectTasks: (projectId: string) => void;
}

function WebhooksGrid(props: GridProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {props.webhooks.map((webhook) => (
        <WebhookCard
          key={webhook.id}
          webhook={webhook}
          project={props.projectMap.get(webhook.projectId)}
          showProjectBadge={props.showProjectBadge}
          onEdit={props.onEdit}
          onDelete={props.onDelete}
          onToggleEnabled={(w) => {
            void props.onUpdateWebhook(w.id, { enabled: !w.enabled });
          }}
          onRegenerateToken={(w) => {
            void props.onUpdateWebhook(w.id, { regenerateToken: true });
          }}
          onSelectProject={props.onOpenProjectTasks}
        />
      ))}
    </div>
  );
}

function toWebhookUpdatePatch(input: CreateWebhookInput): UpdateWebhookInput {
  return {
    name: input.name,
    ...(input.provider !== undefined ? { provider: input.provider } : {}),
    ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
    defaultPriority: input.defaultPriority ?? null,
    defaultLabels: input.defaultLabels ?? null,
    mapping: input.mapping ?? null,
  };
}

function WebhooksPageHeader({ disableNew, onNew }: { readonly disableNew: boolean; readonly onNew: () => void }) {
  return (
    <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
      <div>
        <h1 className="m-0 font-display text-2xl font-bold tracking-tight text-ink">Webhooks</h1>
        <p className="m-0 text-sm text-ink-2">
          Receive incoming alerts from Sentry, Jira, GitHub, or custom JSON endpoints to create tasks
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 self-start">
        <button
          type="button"
          onClick={onNew}
          disabled={disableNew}
          className="inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 focus-visible:outline-focus disabled:opacity-50"
        >
          <Plus size={ICON_SIZE} />
          New Webhook
        </button>
      </div>
    </div>
  );
}

interface WebhooksMainContentProps {
  readonly isLoading: boolean;
  readonly filtered: readonly Webhook[];
  readonly projectMap: ReadonlyMap<string, Project>;
  readonly selectedProjectId: string | undefined;
  readonly searchQuery: string;
  readonly hasDropdownFilters: boolean;
  readonly hasProjects: boolean;
  readonly openModal: (w: Webhook | null) => void;
  readonly onClearFilters: () => void;
  readonly onDelete: (w: Webhook) => void;
  readonly onUpdateWebhook: (id: string, patch: UpdateWebhookInput) => Promise<Webhook>;
  readonly onOpenProjectTasks: (projectId: string) => void;
}

function WebhooksMainContent(props: WebhooksMainContentProps) {
  if (props.isLoading) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-44 animate-pulse rounded-lg border border-rule bg-paper-2" />
        ))}
      </div>
    );
  }
  if (props.filtered.length === 0) {
    return (
      <WebhooksEmptyState
        searchQuery={props.searchQuery}
        hasActiveFilters={props.hasDropdownFilters || Boolean(props.searchQuery)}
        hasDropdownFilters={props.hasDropdownFilters}
        hasProjects={props.hasProjects}
        onCreateFirst={() => {
          props.openModal(null);
        }}
        onClearFilters={props.onClearFilters}
      />
    );
  }
  return (
    <WebhooksGrid
      webhooks={props.filtered}
      projectMap={props.projectMap}
      showProjectBadge={!props.selectedProjectId}
      onEdit={props.openModal}
      onDelete={props.onDelete}
      onUpdateWebhook={props.onUpdateWebhook}
      onOpenProjectTasks={props.onOpenProjectTasks}
    />
  );
}

function useWebhooksController(props: WebhooksViewProps) {
  const [providerFilter, setProviderFilter] = useState<WebhookProvider | "">("");
  const [modalState, setModalState] = useState({ isOpen: false, webhook: null as Webhook | null, openKey: 0 });
  const [deleteTarget, setDeleteTarget] = useState<Webhook | null>(null);

  const openModal = (webhook: Webhook | null) => {
    setModalState((prev) => ({ isOpen: true, webhook, openKey: prev.openKey + 1 }));
  };
  const closeModal = () => {
    setModalState((prev) => ({ ...prev, isOpen: false, webhook: null }));
  };
  async function handleModalSubmit(input: CreateWebhookInput) {
    if (!modalState.webhook) await props.onCreateWebhook(input);
    else await props.onUpdateWebhook(modalState.webhook.id, toWebhookUpdatePatch(input));
  }

  return {
    providerFilter,
    setProviderFilter,
    modalState,
    deleteTarget,
    setDeleteTarget,
    openModal,
    closeModal,
    handleModalSubmit,
  };
}

function WebhooksDialogs(props: {
  readonly ctrl: ReturnType<typeof useWebhooksController>;
  readonly activeProjects: Project[];
  readonly selectedProjectId: string | undefined;
  readonly onDeleteWebhook: WebhooksViewProps["onDeleteWebhook"];
}) {
  const { ctrl } = props;
  return (
    <>
      <WebhookModal
        key={`${ctrl.modalState.webhook?.id ?? "new"}-${String(ctrl.modalState.openKey)}`}
        isOpen={ctrl.modalState.isOpen}
        webhook={ctrl.modalState.webhook}
        projects={props.activeProjects}
        defaultProjectId={props.selectedProjectId}
        onClose={ctrl.closeModal}
        onSubmit={ctrl.handleModalSubmit}
      />
      <DeleteWebhookDialog
        isOpen={Boolean(ctrl.deleteTarget)}
        webhook={ctrl.deleteTarget}
        onClose={() => {
          ctrl.setDeleteTarget(null);
        }}
        onConfirm={props.onDeleteWebhook}
      />
    </>
  );
}

function WebhooksTopSection({
  props,
  ctrl,
  activeProjects,
  hasDropdownFilters,
}: {
  readonly props: WebhooksViewProps;
  readonly ctrl: ReturnType<typeof useWebhooksController>;
  readonly activeProjects: Project[];
  readonly hasDropdownFilters: boolean;
}) {
  return (
    <>
      <WebhooksPageHeader
        disableNew={activeProjects.length === 0}
        onNew={() => {
          ctrl.openModal(null);
        }}
      />
      {(props.webhooks.length > 0 || hasDropdownFilters) && (
        <WebhooksFilterBar
          totalCount={props.webhooks.length}
          activeProjects={activeProjects}
          selectedProjectId={props.selectedProjectId}
          providerFilter={ctrl.providerFilter}
          onSelectProjectFilter={props.onSelectProjectFilter}
          onProviderChange={ctrl.setProviderFilter}
        />
      )}
      {props.error && (
        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
        >
          {props.error}
        </div>
      )}
    </>
  );
}

export function WebhooksView(props: WebhooksViewProps) {
  const { webhooks, projects, isLoading, selectedProjectId, searchQuery } = props;
  const ctrl = useWebhooksController(props);
  const activeProjects = projects.filter((p) => !p.archived);
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const hasDropdownFilters = Boolean(selectedProjectId) || Boolean(ctrl.providerFilter);
  const filtered = filterWebhooksList({
    webhooks,
    selectedProjectId,
    providerFilter: ctrl.providerFilter,
    searchQuery,
    projectMap,
  });

  return (
    <div className="flex flex-col gap-6">
      <WebhooksTopSection
        props={props}
        ctrl={ctrl}
        activeProjects={activeProjects}
        hasDropdownFilters={hasDropdownFilters}
      />
      <WebhooksMainContent
        isLoading={isLoading}
        filtered={filtered}
        projectMap={projectMap}
        selectedProjectId={selectedProjectId}
        searchQuery={searchQuery}
        hasDropdownFilters={hasDropdownFilters}
        hasProjects={activeProjects.length > 0}
        openModal={ctrl.openModal}
        onClearFilters={() => {
          props.onSelectProjectFilter(undefined);
          ctrl.setProviderFilter("");
        }}
        onDelete={ctrl.setDeleteTarget}
        onUpdateWebhook={props.onUpdateWebhook}
        onOpenProjectTasks={props.onOpenProjectTasks}
      />
      <WebhooksDialogs
        ctrl={ctrl}
        activeProjects={activeProjects}
        selectedProjectId={selectedProjectId}
        onDeleteWebhook={props.onDeleteWebhook}
      />
    </div>
  );
}
