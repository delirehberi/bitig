import { useCallback, useEffect, useState } from "react";
import type {
  ImportHierarchyResponse,
  LegacyHierarchyCandidate,
  LegacyHierarchyInventoryResponse,
  OrganisationRole,
  Project,
} from "@bitig/core";
import { useOptionalAuth } from "../../auth/useAuth";
import { dispatchRealtimeEvent } from "../../hooks/useRealtime";
import { fetchLegacyHierarchyInventory, importLegacyHierarchy } from "../../services/hierarchy";
import {
  LegacyHierarchyAlerts,
  LegacyHierarchyCandidateRow,
  LegacyHierarchyFilterBar,
  LegacyHierarchyHeader,
} from "./LegacyHierarchyCandidates";

interface LegacyHierarchyPanelProps {
  readonly projects: readonly Project[];
  readonly role?: OrganisationRole | undefined;
}

function edgeKey(candidate: Pick<LegacyHierarchyCandidate, "proposedParentId" | "childTaskId">): string {
  return `${candidate.proposedParentId}::${candidate.childTaskId}`;
}

function buildCleanSelection(importable: readonly LegacyHierarchyCandidate[]): Set<string> {
  const next = new Set<string>();
  const seenChildren = new Set<string>();
  for (const candidate of importable) {
    if (candidate.conflicts.length > 0 || seenChildren.has(candidate.childTaskId)) continue;
    seenChildren.add(candidate.childTaskId);
    next.add(edgeKey(candidate));
  }
  return next;
}

function toggleCandidateSelection(
  prev: ReadonlySet<string>,
  candidate: LegacyHierarchyCandidate,
  candidates: readonly LegacyHierarchyCandidate[],
): Set<string> {
  const key = edgeKey(candidate);
  const next = new Set(prev);
  if (next.has(key)) {
    next.delete(key);
    return next;
  }
  for (const other of candidates) {
    if (other.childTaskId === candidate.childTaskId) next.delete(edgeKey(other));
  }
  next.add(key);
  return next;
}

function useHierarchyInventory(projectId: string) {
  const [inventory, setInventory] = useState<LegacyHierarchyInventoryResponse | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadInventory = useCallback(async (filterProjectId: string) => {
    setIsLoading(true);
    setError(null);
    try {
      const next = await fetchLegacyHierarchyInventory(filterProjectId || undefined);
      setInventory(next);
      setSelectedKeys(new Set());
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not load legacy hierarchy inventory.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    void fetchLegacyHierarchyInventory(projectId || undefined, controller.signal)
      .then((next) => {
        if (!active || controller.signal.aborted) return;
        setInventory(next);
        setSelectedKeys(new Set());
        setError(null);
      })
      .catch((err: unknown) => {
        if (!active || controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load legacy hierarchy inventory.");
      })
      .finally(() => {
        if (active && !controller.signal.aborted) setIsLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [projectId]);

  return { inventory, selectedKeys, setSelectedKeys, isLoading, setIsLoading, error, setError, loadInventory };
}

interface ImportActionsFooterProps {
  readonly selectedCount: number;
  readonly isSubmitting: boolean;
  readonly hasCleanCandidates: boolean;
  readonly onSelectClean: () => void;
  readonly onClear: () => void;
  readonly onConfirm: () => void;
}

function ImportActionsFooter(props: ImportActionsFooterProps) {
  const { selectedCount, isSubmitting, hasCleanCandidates, onSelectClean, onClear, onConfirm } = props;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-rule pt-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onSelectClean}
          disabled={isSubmitting || !hasCleanCandidates}
          className="rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-paper-3 disabled:opacity-50"
        >
          Select clean candidates
        </button>
        {selectedCount > 0 && (
          <button
            type="button"
            onClick={onClear}
            disabled={isSubmitting}
            className="rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-medium text-ink-3 hover:text-ink disabled:opacity-50"
          >
            Clear selection
          </button>
        )}
      </div>

      <button
        type="button"
        onClick={onConfirm}
        disabled={isSubmitting || selectedCount === 0}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {isSubmitting ? "Importing…" : `Import selected (${String(selectedCount)})`}
      </button>
    </div>
  );
}

interface CandidatesBodyProps {
  readonly isLoading: boolean;
  readonly candidates: readonly LegacyHierarchyCandidate[];
  readonly selectedKeys: ReadonlySet<string>;
  readonly canImport: boolean;
  readonly isSubmitting: boolean;
  readonly onToggle: (candidate: LegacyHierarchyCandidate) => void;
  readonly onSelectClean: () => void;
  readonly onClear: () => void;
  readonly onConfirm: () => void;
}

function LegacyHierarchyBody(props: CandidatesBodyProps) {
  const { isLoading, candidates, selectedKeys, canImport, isSubmitting } = props;
  if (isLoading) {
    return (
      <p role="status" className="m-0 text-sm text-ink-3">
        Scanning legacy hierarchy candidates…
      </p>
    );
  }
  if (candidates.length === 0) {
    return (
      <p className="m-0 rounded-md border border-rule bg-paper-2 px-4 py-3 text-xs text-ink-2">
        No legacy inferred parent-child candidates found.
      </p>
    );
  }
  const hasClean = candidates.some((c) => c.importable && c.conflicts.length === 0);

  return (
    <>
      <div className="divide-y divide-rule rounded-md border border-rule">
        {candidates.map((candidate) => {
          const key = edgeKey(candidate);
          return (
            <LegacyHierarchyCandidateRow
              key={key}
              candidate={candidate}
              edgeKey={key}
              checked={selectedKeys.has(key)}
              disabled={!candidate.importable || !canImport || isSubmitting}
              onToggle={() => {
                props.onToggle(candidate);
              }}
            />
          );
        })}
      </div>
      {canImport && (
        <ImportActionsFooter
          selectedCount={selectedKeys.size}
          isSubmitting={isSubmitting}
          hasCleanCandidates={hasClean}
          onSelectClean={props.onSelectClean}
          onClear={props.onClear}
          onConfirm={props.onConfirm}
        />
      )}
    </>
  );
}

function useImportEdges(
  canImport: boolean,
  projectId: string,
  candidates: readonly LegacyHierarchyCandidate[],
  state: ReturnType<typeof useHierarchyInventory>,
) {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [importResult, setImportResult] = useState<ImportHierarchyResponse | null>(null);

  async function confirmImport() {
    if (!canImport || state.selectedKeys.size === 0 || isSubmitting) return;
    const edges = candidates
      .filter((c) => c.importable && state.selectedKeys.has(edgeKey(c)))
      .map((c) => ({ childTaskId: c.childTaskId, parentTaskId: c.proposedParentId }));
    if (edges.length === 0) return;

    setIsSubmitting(true);
    state.setError(null);
    setImportResult(null);
    try {
      const result = await importLegacyHierarchy({ edges });
      setImportResult(result);
      if (result.imported.length > 0) dispatchRealtimeEvent({ type: "sync" });
      await state.loadInventory(projectId);
    } catch (err: unknown) {
      state.setError(err instanceof Error ? err.message : "Could not import selected hierarchy edges.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return { isSubmitting, importResult, setImportResult, confirmImport };
}

function createSelectionHandlers(
  canImport: boolean,
  isSubmitting: boolean,
  candidates: readonly LegacyHierarchyCandidate[],
  setSelectedKeys: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
) {
  return {
    onToggle: (c: LegacyHierarchyCandidate) => {
      if (c.importable && canImport && !isSubmitting) {
        setSelectedKeys((prev) => toggleCandidateSelection(prev, c, candidates));
      }
    },
    onSelectClean: () => {
      if (canImport && !isSubmitting) {
        setSelectedKeys(buildCleanSelection(candidates.filter((c) => c.importable)));
      }
    },
    onClear: () => {
      setSelectedKeys(new Set());
    },
  };
}

/**
 * Read-only inventory and human-confirmed import panel for legacy inferred parent-child links (#BIT-195).
 */
export function LegacyHierarchyPanel({ projects, role }: LegacyHierarchyPanelProps) {
  const auth = useOptionalAuth();
  const effectiveRole: OrganisationRole = role ?? auth?.currentRole ?? "owner";
  const canImport = effectiveRole !== "viewer";
  const [projectId, setProjectId] = useState<string>("");
  const state = useHierarchyInventory(projectId);
  const candidates = state.inventory?.candidates ?? [];
  const importer = useImportEdges(canImport, projectId, candidates, state);
  const selectionHandlers = createSelectionHandlers(
    canImport,
    importer.isSubmitting,
    candidates,
    state.setSelectedKeys,
  );

  return (
    <section
      aria-labelledby="legacy-hierarchy-heading"
      className="flex flex-col gap-5 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <LegacyHierarchyHeader inventory={state.inventory} canImport={canImport} effectiveRole={effectiveRole} />
      <LegacyHierarchyFilterBar
        projectId={projectId}
        activeProjects={projects.filter((p) => !p.archived)}
        inventory={state.inventory}
        candidateCount={candidates.length}
        busy={state.isLoading || importer.isSubmitting}
        onProjectChange={(next) => {
          importer.setImportResult(null);
          setProjectId(next);
        }}
        onRefresh={() => {
          importer.setImportResult(null);
          void state.loadInventory(projectId);
        }}
      />
      <LegacyHierarchyAlerts error={state.error} importResult={importer.importResult} />
      <LegacyHierarchyBody
        isLoading={state.isLoading}
        candidates={candidates}
        selectedKeys={state.selectedKeys}
        canImport={canImport}
        isSubmitting={importer.isSubmitting}
        {...selectionHandlers}
        onConfirm={() => void importer.confirmImport()}
      />
    </section>
  );
}
