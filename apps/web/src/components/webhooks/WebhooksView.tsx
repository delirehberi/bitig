import {
  WEBHOOK_PROVIDERS,
  type CreateWebhookInput,
  type Project,
  type UpdateWebhookInput,
  type Webhook,
  type WebhookProvider,
} from "@bitig/core";
import { Plus, Search, Webhook as WebhookIcon } from "lucide-react";
import { useState } from "react";
import { DeleteWebhookDialog } from "./DeleteWebhookDialog";
import { WEBHOOK_PROVIDER_LABELS } from "./webhook-constants";
import { WebhookCard } from "./WebhookCard";
import { WebhookModal } from "./WebhookModal";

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

interface FilterBarProps {
  readonly totalCount: number;
  readonly activeProjects: readonly Project[];
  readonly selectedProjectId: string | undefined;
  readonly providerFilter: WebhookProvider | "";
  readonly onSelectProjectFilter: (projectId: string | undefined) => void;
  readonly onProviderChange: (provider: WebhookProvider | "") => void;
}

function WebhooksFilterBar(props: FilterBarProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rule bg-paper p-3 shadow-xs">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
          <span>Project:</span>
          <select
            value={props.selectedProjectId ?? ""}
            onChange={(e) => {
              props.onSelectProjectFilter(e.target.value || undefined);
            }}
            className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
          >
            <option value="">All Projects ({props.totalCount})</option>
            {props.activeProjects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
          <span>Provider:</span>
          <select
            value={props.providerFilter}
            onChange={(e) => {
              props.onProviderChange(e.target.value as WebhookProvider | "");
            }}
            className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
          >
            <option value="">All Providers</option>
            {WEBHOOK_PROVIDERS.map((p) => (
              <option key={p} value={p}>
                {WEBHOOK_PROVIDER_LABELS[p]}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}

function emptyWebhooksDescription(searchQuery: string, hasActiveFilters: boolean, hasProjects: boolean): string {
  if (searchQuery) return `No webhooks matched "${searchQuery}". Try a different search term.`;
  if (hasActiveFilters) return "No webhooks matched the selected filters.";
  if (!hasProjects) return "Create a project first so you can attach incoming webhooks to it.";
  return "Create an incoming webhook to automatically turn Sentry, Jira, or GitHub events into tasks.";
}

interface EmptyStateProps {
  readonly searchQuery: string;
  readonly hasActiveFilters: boolean;
  readonly hasDropdownFilters: boolean;
  readonly hasProjects: boolean;
  readonly onCreateFirst: () => void;
  readonly onClearFilters: () => void;
}

function WebhooksEmptyState(props: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-rule bg-paper-2 p-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-paper text-ink-3">
        {props.hasActiveFilters ? <Search size={24} /> : <WebhookIcon size={24} />}
      </div>
      <h3 className="m-0 mt-4 font-display text-base font-bold text-ink">
        {props.hasActiveFilters ? "No matching webhooks found" : "No webhooks yet"}
      </h3>
      <p className="m-0 mt-1 max-w-sm text-xs text-ink-2">
        {emptyWebhooksDescription(props.searchQuery, props.hasActiveFilters, props.hasProjects)}
      </p>
      {!props.hasActiveFilters && props.hasProjects && (
        <button
          type="button"
          onClick={props.onCreateFirst}
          className="mt-5 inline-flex items-center gap-2 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 focus-visible:outline-focus"
        >
          <Plus size={ICON_SIZE} />
          Create your first webhook
        </button>
      )}
      {props.hasDropdownFilters && (
        <button
          type="button"
          onClick={props.onClearFilters}
          className="mt-4 inline-flex items-center gap-2 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-paper-2 hover:text-ink focus-visible:outline-focus"
        >
          Clear filters
        </button>
      )}
    </div>
  );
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

export function WebhooksView(props: WebhooksViewProps) {
  const { webhooks, projects, isLoading, error, selectedProjectId, searchQuery } = props;
  const [providerFilter, setProviderFilter] = useState<WebhookProvider | "">("");
  const [modalState, setModalState] = useState<{ isOpen: boolean; webhook: Webhook | null; openKey: number }>({
    isOpen: false,
    webhook: null,
    openKey: 0,
  });
  const [deleteTarget, setDeleteTarget] = useState<Webhook | null>(null);

  const activeProjects = projects.filter((p) => !p.archived);
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const hasDropdownFilters = Boolean(selectedProjectId) || Boolean(providerFilter);
  const filtered = filterWebhooksList({ webhooks, selectedProjectId, providerFilter, searchQuery, projectMap });
  const openModal = (webhook: Webhook | null) => {
    setModalState((prev) => ({ isOpen: true, webhook, openKey: prev.openKey + 1 }));
  };

  async function handleModalSubmit(input: CreateWebhookInput) {
    if (!modalState.webhook) await props.onCreateWebhook(input);
    else await props.onUpdateWebhook(modalState.webhook.id, toWebhookUpdatePatch(input));
  }

  return (
    <div className="flex flex-col gap-6">
      <WebhooksPageHeader
        disableNew={activeProjects.length === 0}
        onNew={() => {
          openModal(null);
        }}
      />
      {(webhooks.length > 0 || hasDropdownFilters) && (
        <WebhooksFilterBar
          totalCount={webhooks.length}
          activeProjects={activeProjects}
          selectedProjectId={selectedProjectId}
          providerFilter={providerFilter}
          onSelectProjectFilter={props.onSelectProjectFilter}
          onProviderChange={setProviderFilter}
        />
      )}
      {error && (
        <div
          role="alert"
          className="rounded-md border border-danger/30 bg-danger-soft p-4 text-sm font-medium text-danger"
        >
          {error}
        </div>
      )}
      {isLoading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 animate-pulse rounded-lg border border-rule bg-paper-2" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <WebhooksEmptyState
          searchQuery={searchQuery}
          hasActiveFilters={hasDropdownFilters || Boolean(searchQuery)}
          hasDropdownFilters={hasDropdownFilters}
          hasProjects={activeProjects.length > 0}
          onCreateFirst={() => {
            openModal(null);
          }}
          onClearFilters={() => {
            props.onSelectProjectFilter(undefined);
            setProviderFilter("");
          }}
        />
      ) : (
        <WebhooksGrid
          webhooks={filtered}
          projectMap={projectMap}
          showProjectBadge={!selectedProjectId}
          onEdit={openModal}
          onDelete={setDeleteTarget}
          onUpdateWebhook={props.onUpdateWebhook}
          onOpenProjectTasks={props.onOpenProjectTasks}
        />
      )}
      <WebhookModal
        key={`${modalState.webhook?.id ?? "new"}-${String(modalState.openKey)}`}
        isOpen={modalState.isOpen}
        webhook={modalState.webhook}
        projects={activeProjects}
        defaultProjectId={selectedProjectId}
        onClose={() => {
          setModalState((prev) => ({ ...prev, isOpen: false, webhook: null }));
        }}
        onSubmit={handleModalSubmit}
      />
      <DeleteWebhookDialog
        isOpen={Boolean(deleteTarget)}
        webhook={deleteTarget}
        onClose={() => {
          setDeleteTarget(null);
        }}
        onConfirm={props.onDeleteWebhook}
      />
    </div>
  );
}
