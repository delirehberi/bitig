import { useCallback, useEffect, useState } from "react";
import type { ModelLevelGrid } from "@bitig/core";
import { fetchModelLevelGrid, saveModelLevelGrid, suggestModelLevels } from "../../../services/model-levels";
import { draftFromGrid, toSaveInput, type ModelLevelDraft } from "./model-level-draft";

const ROUTER_FAILURE_MESSAGES: Readonly<Record<string, string>> = {
  router_disabled: "the AI router is off",
  not_configured: "the AI router is not set up",
  no_token: "the AI router has no API token",
  timeout: "the AI router timed out",
};

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

type SuggestResult = Awaited<ReturnType<typeof suggestModelLevels>>;

function formatSuggestNotice(result: SuggestResult): string {
  const added = result.added.rule + result.added.router;
  const why = result.routerFailure
    ? ` (${ROUTER_FAILURE_MESSAGES[result.routerFailure] ?? `router: ${result.routerFailure}`})`
    : "";
  const left =
    result.unplaced.length > 0 ? ` ${String(result.unplaced.length)} model(s) still need a level${why}.` : "";
  return `${String(added)} new suggestion(s): ${String(result.added.rule)} by rule, ${String(result.added.router)} by the AI router.${left}`;
}

function useLoadGrid(
  orgSlug: string,
  hostId: string | null,
  apply: (next: ModelLevelGrid) => void,
  setError: (msg: string | null) => void,
) {
  useEffect(() => {
    const controller = new AbortController();
    fetchModelLevelGrid(orgSlug, hostId, controller.signal)
      .then((loaded) => {
        if (!controller.signal.aborted) apply(loaded);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) setError(errorMessage(err, "Could not load model levels."));
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug, hostId, apply, setError]);
}

async function persistModelLevelDraft(orgSlug: string, draft: ModelLevelDraft, grid: ModelLevelGrid) {
  const levelKeys = grid.levels.map((level) => level.key);
  return saveModelLevelGrid(orgSlug, toSaveInput(draft, levelKeys));
}

/**
 * Loads, edits, suggests and saves one scope of the model level grid (BIT-296). The caller remounts it
 * (a `key` per scope) when the scope changes, so no state leaks between scopes.
 */
export function useModelLevelGrid(orgSlug: string, hostId: string | null) {
  const [grid, setGrid] = useState<ModelLevelGrid | null>(null);
  const [draft, setDraft] = useState<ModelLevelDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<"saving" | "suggesting" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const apply = useCallback((next: ModelLevelGrid) => {
    setGrid(next);
    setDraft(draftFromGrid(next));
    setDirty(false);
  }, []);

  useLoadGrid(orgSlug, hostId, apply, setError);

  const edit = useCallback((change: (current: ModelLevelDraft) => ModelLevelDraft) => {
    setDraft((current) => (current ? change(current) : current));
    setDirty(true);
    setNotice(null);
  }, []);

  async function save() {
    if (!draft || !grid) return;
    setBusy("saving");
    setError(null);
    try {
      apply(await persistModelLevelDraft(orgSlug, draft, grid));
      setNotice("Model levels saved.");
    } catch (err) {
      setError(errorMessage(err, "Could not save model levels."));
    } finally {
      setBusy(null);
    }
  }

  async function suggest() {
    setBusy("suggesting");
    setError(null);
    try {
      const result = await suggestModelLevels(orgSlug, hostId);
      apply(result.grid);
      setNotice(formatSuggestNotice(result));
    } catch (err) {
      setError(errorMessage(err, "Could not suggest model levels."));
    } finally {
      setBusy(null);
    }
  }

  return { grid, draft, dirty, busy, error, notice, edit, save, suggest };
}
