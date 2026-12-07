import { useEffect, useRef, useState } from "react";
import type { ProjectMemoryEntry } from "@bitig/core";
import { listProjectMemory, searchProjectMemory } from "../../services/project-memory";

const LOAD_ERROR = "Could not load project memory.";

export function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message.length > 0 ? err.message : fallback;
}

/** The status line and the action error under the filters. */
export function useMemoryNotices() {
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const clearNotices = (): void => {
    setNotice(null);
    setActionError(null);
  };
  return { notice, actionError, setNotice, setActionError, clearNotices };
}

export function useProjectMemoryEntries(projectId: string) {
  const [entries, setEntries] = useState<ProjectMemoryEntry[] | null>(null);
  const [taskCodes, setTaskCodes] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listProjectMemory(projectId, {}, controller.signal)
      .then((loaded) => {
        setEntries(loaded.entries);
        setTaskCodes(loaded.taskCodes);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(err, LOAD_ERROR));
      });
    return () => {
      controller.abort();
    };
  }, [projectId]);

  return { entries, setEntries, taskCodes, setTaskCodes, loadError };
}

interface MemorySearchCallbacks {
  readonly onError: (message: string | null) => void;
  readonly onTaskCodes: (codes: Record<string, string>) => void;
}

/** One request at a time: starting another, switching project or unmounting aborts the previous one. */
function useLatestRequest(projectId: string) {
  const abortRef = useRef<AbortController | null>(null);

  const abort = (): void => {
    abortRef.current?.abort();
    abortRef.current = null;
  };
  const start = (): AbortController => {
    abort();
    const controller = new AbortController();
    abortRef.current = controller;
    return controller;
  };
  useEffect(
    () => () => {
      abortRef.current?.abort();
      abortRef.current = null;
    },
    [projectId],
  );

  return { start, abort };
}

export function useMemorySearch(projectId: string, { onError, onTaskCodes }: MemorySearchCallbacks) {
  const [input, setInput] = useState("");
  const [activeQuery, setActiveQuery] = useState("");
  const [results, setResults] = useState<ProjectMemoryEntry[] | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const { start, abort } = useLatestRequest(projectId);

  /** Drops the active search but keeps what is typed. */
  const reset = (): void => {
    abort();
    setActiveQuery("");
    setResults(null);
    setIsSearching(false);
  };

  function run(query: string): void {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      reset();
      return;
    }
    const controller = start();
    setActiveQuery(trimmed);
    setIsSearching(true);
    onError(null);
    searchProjectMemory(projectId, { q: trimmed }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setResults(result.entries);
        if (Object.keys(result.taskCodes).length > 0) onTaskCodes(result.taskCodes);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        onError(errorMessage(err, "Could not search project memory."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsSearching(false);
      });
  }

  function changeInput(value: string): void {
    setInput(value);
    if (value.trim().length === 0 && activeQuery.length > 0) reset();
  }

  function clear(): void {
    setInput("");
    reset();
  }

  return { input, activeQuery, results, setResults, isSearching, run, changeInput, clear };
}
