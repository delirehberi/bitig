import { WEBHOOK_PROVIDERS, type Project, type WebhookProvider } from "@bitig/core";
import { Plus, Search, Webhook as WebhookIcon } from "lucide-react";
import { WEBHOOK_PROVIDER_LABELS } from "./webhook-constants";

const ICON_SIZE = 16;

export interface WebhooksFilterBarProps {
  readonly totalCount: number;
  readonly activeProjects: readonly Project[];
  readonly selectedProjectId: string | undefined;
  readonly providerFilter: WebhookProvider | "";
  readonly onSelectProjectFilter: (projectId: string | undefined) => void;
  readonly onProviderChange: (provider: WebhookProvider | "") => void;
}

export function WebhooksFilterBar(props: WebhooksFilterBarProps) {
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

export interface WebhooksEmptyStateProps {
  readonly searchQuery: string;
  readonly hasActiveFilters: boolean;
  readonly hasDropdownFilters: boolean;
  readonly hasProjects: boolean;
  readonly onCreateFirst: () => void;
  readonly onClearFilters: () => void;
}

export function WebhooksEmptyState(props: WebhooksEmptyStateProps) {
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
