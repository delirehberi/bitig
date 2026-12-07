import { useEffect, useState } from "react";
import { resolveApprovalGates, type ApprovalGateSettings, type TaskApprovalGates } from "@bitig/core";
import {
  fetchProjectApprovalGates,
  fetchTaskApprovalGates,
  saveProjectApprovalGates,
  saveTaskApprovalGates,
} from "../services/approval-gates";

export type ApprovalGatesScope =
  { readonly kind: "project"; readonly id: string } | { readonly kind: "task"; readonly id: string };

async function load(scope: ApprovalGatesScope, signal: AbortSignal): Promise<TaskApprovalGates> {
  if (scope.kind === "task") return fetchTaskApprovalGates(scope.id, signal);
  const project = await fetchProjectApprovalGates(scope.id, signal);
  return { project, task: {}, active: resolveApprovalGates(project, undefined) };
}

async function save(scope: ApprovalGatesScope, gates: ApprovalGateSettings): Promise<TaskApprovalGates> {
  if (scope.kind === "task") return saveTaskApprovalGates(scope.id, gates);
  const project = await saveProjectApprovalGates(scope.id, gates);
  return { project, task: {}, active: resolveApprovalGates(project, undefined) };
}

/**
 * A project's or task's approval gates (#BIT-288). `gates` stays `null` when they cannot be loaded
 * (e.g. local mode without the worker), so the settings are hidden rather than shown wrong.
 */
export function useApprovalGates(scope: ApprovalGatesScope) {
  const { kind, id } = scope;
  const key = `${kind}:${id}`;
  // Kept with the scope it belongs to, so another project or task never shows these settings.
  const [loaded, setLoaded] = useState<{ readonly key: string; readonly gates: TaskApprovalGates } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    load({ kind, id }, controller.signal)
      .then((gates) => {
        if (!controller.signal.aborted) setLoaded({ key: `${kind}:${id}`, gates });
      })
      .catch((failure: unknown) => {
        if (!controller.signal.aborted) console.warn("Could not load approval gates", failure);
      });
    return () => {
      controller.abort();
    };
  }, [kind, id]);

  async function update(next: ApprovalGateSettings): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      setLoaded({ key, gates: await save({ kind, id }, next) });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save approval gates");
    } finally {
      setSaving(false);
    }
  }

  return { gates: loaded?.key === key ? loaded.gates : null, saving, error, update };
}
