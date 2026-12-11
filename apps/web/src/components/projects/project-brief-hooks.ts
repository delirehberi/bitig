import { useCallback, useEffect, useState } from "react";
import { getProjectBrief, saveProjectBrief, unpinProjectBrief, type ProjectBrief } from "../../services/project-memory";
import { errorMessage } from "./memory-hooks";

const LOAD_ERROR = "Could not load the project brief.";
const SAVE_ERROR = "Could not pin the project brief.";
const UNPIN_ERROR = "Could not unpin the project brief.";

function useBriefLoad(projectId: string) {
  const [brief, setBrief] = useState<ProjectBrief | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const reload = useCallback(async (): Promise<void> => {
    try {
      setBrief(await getProjectBrief(projectId));
      setLoadError(null);
    } catch (err: unknown) {
      setLoadError(errorMessage(err, LOAD_ERROR));
    }
    setLoaded(true);
  }, [projectId]);

  useEffect(() => {
    const controller = new AbortController();
    void getProjectBrief(projectId, controller.signal)
      .then((next) => {
        setBrief(next);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError(errorMessage(err, LOAD_ERROR));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoaded(true);
      });
    return () => {
      controller.abort();
    };
  }, [projectId]);

  return { brief, loaded, loadError, reload };
}

/**
 * Loads the project brief and runs the pin/unpin actions. `draft` is the editor text while editing
 * and `null` otherwise. Every successful write reloads the brief, because the write responses do not
 * carry `generatedAt` or `stale`.
 */
export function useProjectBrief(projectId: string) {
  const { brief, loaded, loadError, reload } = useBriefLoad(projectId);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);

  const runWrite = async (write: () => Promise<void>, fallback: string): Promise<boolean> => {
    setBusy(true);
    setActionError(null);
    try {
      await write();
      await reload();
      return true;
    } catch (err: unknown) {
      setActionError(errorMessage(err, fallback));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (body: string): Promise<void> => {
    const saved = await runWrite(() => saveProjectBrief(projectId, body), SAVE_ERROR);
    if (saved) setDraft(null);
  };

  const unpin = async (): Promise<void> => {
    await runWrite(() => unpinProjectBrief(projectId), UNPIN_ERROR);
  };

  return {
    brief,
    loaded,
    loadError,
    actionError,
    busy,
    draft,
    startEditing: () => {
      setActionError(null);
      setDraft(brief?.body ?? "");
    },
    cancelEditing: () => {
      setActionError(null);
      setDraft(null);
    },
    changeDraft: setDraft,
    save,
    unpin,
  };
}
