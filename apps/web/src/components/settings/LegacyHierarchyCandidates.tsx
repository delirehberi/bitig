import { AlertTriangle, CheckCircle2, GitBranch, RefreshCw } from "lucide-react";
import type {
  ImportHierarchyResponse,
  LegacyHierarchyCandidate,
  LegacyHierarchyConflictReason,
  LegacyHierarchyInventoryResponse,
  LegacyHierarchyProvenance,
  OrganisationRole,
  Project,
} from "@bitig/core";

const PROVENANCE_LABELS: Record<LegacyHierarchyProvenance, string> = {
  run_child: "Run child",
  run_parent_task: "Run parent",
  run_waiting_for: "Run waiting",
  checklist_mention: "Checklist mention",
  description_mention: "Description mention",
  reverse_dependency: "Reverse dependency",
};

const CONFLICT_LABELS: Record<LegacyHierarchyConflictReason, string> = {
  multiple_parents: "Multiple parents",
  cross_project: "Cross-project",
  cycle: "Cycle",
  parent_dependency: "Depends on parent",
  already_parented: "Already parented",
};

const HARD_CONFLICTS = new Set<LegacyHierarchyConflictReason>(["cross_project", "cycle", "already_parented"]);

interface HeaderProps {
  readonly inventory: LegacyHierarchyInventoryResponse | null;
  readonly canImport: boolean;
  readonly effectiveRole: OrganisationRole;
}

export function LegacyHierarchyHeader({ inventory, canImport, effectiveRole }: HeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h2
          id="legacy-hierarchy-heading"
          className="m-0 flex items-center gap-2 font-display text-lg font-bold text-ink"
        >
          <GitBranch size={18} aria-hidden="true" className="text-accent-ink" />
          Explicit Task Hierarchy &amp; Legacy Import
        </h2>
        <p className="m-0 text-xs text-ink-2">
          Inspect legacy inferred parent-child candidates from run ancestry, checklist/description mentions, and reverse
          dependencies. Nothing is promoted automatically; select clean edges below and confirm to set{" "}
          <code className="font-mono">parentId</code>.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {inventory && (
          <span
            data-testid="hierarchy-mode-badge"
            className="inline-flex items-center rounded-pill border border-rule bg-paper-2 px-3 py-1 font-mono text-2xs font-semibold text-ink-2"
          >
            Mode: {inventory.hierarchyMode}
          </span>
        )}
        {!canImport && (
          <span className="inline-flex items-center rounded-pill border border-rule bg-paper-2 px-3 py-1 text-xs font-medium text-ink-3">
            Read-only ({effectiveRole})
          </span>
        )}
      </div>
    </div>
  );
}

interface FilterBarProps {
  readonly projectId: string;
  readonly activeProjects: readonly Project[];
  readonly inventory: LegacyHierarchyInventoryResponse | null;
  readonly candidateCount: number;
  readonly busy: boolean;
  readonly onProjectChange: (next: string) => void;
  readonly onRefresh: () => void;
}

export function LegacyHierarchyFilterBar(props: FilterBarProps) {
  const { projectId, activeProjects, inventory, candidateCount, busy, onProjectChange, onRefresh } = props;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-paper-2 px-4 py-3">
      <label className="flex items-center gap-2 text-xs font-semibold text-ink-2">
        <span>Project:</span>
        <select
          aria-label="Filter hierarchy inventory by project"
          value={projectId}
          onChange={(e) => {
            onProjectChange(e.target.value);
          }}
          className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs text-ink focus-visible:outline-focus"
        >
          <option value="">All Projects ({activeProjects.length})</option>
          {activeProjects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>

      <div className="flex flex-wrap items-center gap-2">
        {inventory && (
          <span className="text-xs text-ink-3">
            {String(inventory.alreadyParentedCount)} of {String(inventory.totalTasks)} tasks parented ·{" "}
            {String(candidateCount)} candidate{candidateCount === 1 ? "" : "s"}
          </span>
        )}
        <button
          type="button"
          onClick={onRefresh}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-medium text-ink-2 hover:bg-paper-3 disabled:opacity-50"
        >
          <RefreshCw size={13} aria-hidden="true" />
          Refresh
        </button>
      </div>
    </div>
  );
}

export function LegacyHierarchyAlerts({
  error,
  importResult,
}: {
  readonly error: string | null;
  readonly importResult: ImportHierarchyResponse | null;
}) {
  return (
    <>
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
        >
          <AlertTriangle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}
      {importResult && (
        <div
          role="status"
          className="flex flex-col gap-2 rounded-md border border-accent/30 bg-accent-soft px-4 py-3 text-xs text-accent-ink"
        >
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 size={15} aria-hidden="true" />
            <span>
              Imported {String(importResult.imported.length)} explicit parent link
              {importResult.imported.length === 1 ? "" : "s"}
              {importResult.rejected.length > 0 ? `, ${String(importResult.rejected.length)} rejected` : ""}.
            </span>
          </div>
          {importResult.rejected.length > 0 && (
            <ul className="m-0 list-disc pl-5 text-danger">
              {importResult.rejected.map((item) => (
                <li key={`${item.parentTaskId}::${item.childTaskId}`}>
                  <code className="font-mono">{item.childTaskId}</code> →{" "}
                  <code className="font-mono">{item.parentTaskId}</code>: {item.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}

interface CandidateBadgesProps {
  readonly candidate: LegacyHierarchyCandidate;
}

function CandidateBadges({ candidate }: CandidateBadgesProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {candidate.provenance.map((source) => (
        <span
          key={source}
          className="rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2"
        >
          {PROVENANCE_LABELS[source]}
        </span>
      ))}
      {candidate.conflicts.map((conflict) => {
        const tone = HARD_CONFLICTS.has(conflict)
          ? "border-danger/30 bg-danger-soft text-danger"
          : "border-accent/30 bg-accent-soft text-accent-ink";
        const suffix =
          conflict === "already_parented" && candidate.currentParentCode ? ` (${candidate.currentParentCode})` : "";
        return (
          <span key={conflict} className={`rounded-pill border px-2 py-0.5 text-2xs font-semibold ${tone}`}>
            {CONFLICT_LABELS[conflict]}
            {suffix}
          </span>
        );
      })}
    </div>
  );
}

interface CandidateRowProps {
  readonly candidate: LegacyHierarchyCandidate;
  readonly edgeKey: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}

export function LegacyHierarchyCandidateRow({ candidate, edgeKey, checked, disabled, onToggle }: CandidateRowProps) {
  const checkboxId = `hierarchy-candidate-${edgeKey}`;
  const childLabel = candidate.childCode ?? candidate.childTaskId;
  const parentLabel = candidate.proposedParentCode ?? candidate.proposedParentId;

  return (
    <div
      data-testid={`hierarchy-candidate-${childLabel}-${parentLabel}`}
      className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-3">
        <input
          id={checkboxId}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={onToggle}
          aria-label={`Select ${childLabel} under ${parentLabel}`}
          className="mt-0.5 size-4 rounded border-rule accent-accent disabled:opacity-40"
        />
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={checkboxId} className="flex flex-wrap items-baseline gap-1.5 text-sm text-ink">
            <span className="font-mono text-xs font-semibold text-ink-2">{childLabel}</span>
            <span className="font-semibold">{candidate.childTitle}</span>
            <span className="text-xs text-ink-3">→ Parent:</span>
            <span className="font-mono text-xs font-semibold text-accent-ink">{parentLabel}</span>
            <span className="text-xs text-ink-2">{candidate.proposedParentTitle}</span>
          </label>
          <CandidateBadges candidate={candidate} />
        </div>
      </div>
    </div>
  );
}
