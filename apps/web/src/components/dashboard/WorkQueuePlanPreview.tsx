import { AlertTriangle, X } from "lucide-react";
import type { Project, RunLevel, T3ModelCapability } from "@bitig/core";
import { hrefFor } from "../../routing/router";
import type { WorkQueuePlanLane, WorkQueuePlanRow, WorkQueuePlanView } from "../../services/work-queue";
import { WorkQueuePlanRowItem } from "./WorkQueuePlanRowItem";
import {
  approvableRows,
  describeLaneWaves,
  planWarnings,
  suggestionLabel,
  unknownKeyMessage,
  type RowOverrideDraft,
} from "./work-queue-model";

interface WorkQueuePlanPreviewProps {
  readonly plan: WorkQueuePlanView;
  readonly projects: readonly Project[];
  readonly levels: readonly RunLevel[];
  readonly capabilities: readonly T3ModelCapability[];
  readonly approvals: ReadonlySet<string>;
  readonly drafts: ReadonlyMap<string, RowOverrideDraft>;
  readonly queueCount: number;
  readonly busy: boolean;
  readonly onRemoveCode: (code: string) => void;
  readonly onPickSuggestion: (unknownKey: string, suggestion: string) => void;
  readonly onReplaceCode: (from: string, to: string) => void;
  readonly onAddCodes: (codes: readonly string[]) => void;
  readonly onToggleApproval: (code: string, approved: boolean) => void;
  readonly onToggleApproveAll: (approved: boolean) => void;
  readonly onChangeDraft: (code: string, draft: RowOverrideDraft) => void;
  readonly onConfirm: () => void;
}

const SECONDARY_BUTTON =
  "inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-50 focus-visible:outline-focus";

interface ParsedCodesChipsProps {
  readonly items: WorkQueuePlanView["parse"]["items"];
  readonly busy: boolean;
  readonly onRemoveCode: (code: string) => void;
}

function ParsedCodesChips({ items, busy, onRemoveCode }: ParsedCodesChipsProps) {
  if (items.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-wrap gap-2 p-0" aria-label="Parsed codes">
      {items.map((item) => (
        <li
          key={item.code}
          className="inline-flex items-center gap-1 rounded-pill bg-paper-3 py-0.5 pl-2.5 pr-1 font-mono text-xs font-semibold text-ink"
        >
          {item.code}
          <button
            type="button"
            aria-label={`Remove ${item.code}`}
            disabled={busy}
            onClick={() => {
              onRemoveCode(item.code);
            }}
            className="inline-flex size-5 items-center justify-center rounded-pill text-ink-3 hover:bg-paper-2 hover:text-ink disabled:opacity-50 focus-visible:outline-focus"
          >
            <X size={12} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

interface UnknownKeysListProps {
  readonly unknownKeys: WorkQueuePlanView["parse"]["unknownKeys"];
  readonly projects: readonly Project[];
  readonly busy: boolean;
  readonly onPickSuggestion: (unknownKey: string, suggestion: string) => void;
}

function UnknownKeysList({ unknownKeys, projects, busy, onPickSuggestion }: UnknownKeysListProps) {
  return (
    <>
      {unknownKeys.map((unknown) => (
        <div
          key={unknown.key}
          className="flex flex-wrap items-center gap-2 rounded-md bg-accent-soft px-3 py-2 text-sm text-ink"
        >
          <span>{unknownKeyMessage(unknown.key, unknown.suggestions, projects)}</span>
          {unknown.suggestions.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              disabled={busy}
              onClick={() => {
                onPickSuggestion(unknown.key, suggestion);
              }}
              className={SECONDARY_BUTTON}
            >
              Use {suggestionLabel(suggestion, projects)}
            </button>
          ))}
        </div>
      ))}
    </>
  );
}

function PlanLanesList({
  lanes,
  rows,
}: {
  readonly lanes: readonly WorkQueuePlanLane[];
  readonly rows: readonly WorkQueuePlanRow[];
}) {
  if (lanes.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Lanes">
      {lanes.map((lane) => {
        const waves = describeLaneWaves(lane, rows);
        return (
          <li key={lane.projectId} className="flex flex-col gap-0.5 text-sm text-ink-2">
            <span className="font-semibold text-ink">
              {lane.projectKey} · {lane.projectName}
              {lane.needsQueueUmbrella && (
                <span className="font-normal text-ink-3"> · one PR through a queue umbrella</span>
              )}
            </span>
            {waves && <span className="break-words text-xs">{waves}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function PlannedTasksSection(props: WorkQueuePlanPreviewProps) {
  const { plan, approvals, busy } = props;
  if (plan.rows.length === 0) return null;
  const pending = approvableRows(plan);
  const allApproved = pending.length > 0 && pending.every((row) => approvals.has(row.code));
  const projectsLink = hrefFor({ name: "projects" });

  return (
    <div className="flex flex-col gap-2">
      {pending.length > 1 && (
        <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink-2">
          <input
            type="checkbox"
            checked={allApproved}
            disabled={busy}
            onChange={(e) => {
              props.onToggleApproveAll(e.target.checked);
            }}
          />
          Approve all ({pending.length})
        </label>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0" aria-label="Planned tasks">
        {plan.rows.map((row) => (
          <WorkQueuePlanRowItem
            key={row.code}
            row={row}
            levels={props.levels}
            capabilities={props.capabilities}
            draft={props.drafts.get(row.code)}
            approved={approvals.has(row.code)}
            busy={busy}
            projectsLink={projectsLink}
            onToggleApproval={props.onToggleApproval}
            onReplaceCode={props.onReplaceCode}
            onAddCodes={props.onAddCodes}
            onChangeDraft={props.onChangeDraft}
          />
        ))}
      </ul>
    </div>
  );
}

/** The plan for a prompt: chips, one row per task, lanes with waves and the single confirm button. */
export function WorkQueuePlanPreview(props: WorkQueuePlanPreviewProps) {
  const { plan, projects, queueCount, busy } = props;
  const warnings = planWarnings(plan);

  return (
    <div className="flex flex-col gap-4" aria-label="Plan preview" role="group">
      <ParsedCodesChips items={plan.parse.items} busy={busy} onRemoveCode={props.onRemoveCode} />
      <UnknownKeysList
        unknownKeys={plan.parse.unknownKeys}
        projects={projects}
        busy={busy}
        onPickSuggestion={props.onPickSuggestion}
      />

      {warnings.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0" aria-label="Warnings">
          {warnings.map((warning) => (
            <li key={warning} className="flex items-start gap-1.5 text-xs text-ink-2">
              <AlertTriangle size={14} className="mt-px shrink-0 text-accent-ink" aria-hidden="true" />
              <span>{warning}</span>
            </li>
          ))}
        </ul>
      )}

      <PlannedTasksSection {...props} />
      <PlanLanesList lanes={plan.lanes} rows={plan.rows} />

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || queueCount === 0}
          onClick={props.onConfirm}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-focus"
        >
          Queue {queueCount} {queueCount === 1 ? "task" : "tasks"}
        </button>
        {queueCount === 0 && <span className="text-xs text-ink-3">Nothing in this plan can be queued yet.</span>}
      </div>
    </div>
  );
}
