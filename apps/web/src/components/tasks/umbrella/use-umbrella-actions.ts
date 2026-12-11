import { useState } from "react";
import {
  startUmbrellaReadyChildren,
  stopAllUmbrellaChildren,
  stopTaskT3Run,
  syncUmbrellaFromBase,
} from "../../../services/t3";

type UmbrellaReload = (options?: { readonly quiet?: boolean | undefined }) => Promise<void>;

function useBatchStartAction(
  taskId: string,
  load: UmbrellaReload,
  setError: (err: string | null) => void,
  setConfirmingBatch: (value: boolean) => void,
) {
  const [isStartingBatch, setIsStartingBatch] = useState(false);

  async function handleConfirmStartReady() {
    setIsStartingBatch(true);
    setError(null);
    try {
      await startUmbrellaReadyChildren(taskId);
      setConfirmingBatch(false);
      await load({ quiet: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not start ready children.");
    } finally {
      setIsStartingBatch(false);
    }
  }

  return { isStartingBatch, handleConfirmStartReady };
}

function useStopActions(taskId: string, load: UmbrellaReload, setError: (err: string | null) => void) {
  const [stoppingTaskId, setStoppingTaskId] = useState<string | null>(null);
  const [isStoppingAll, setIsStoppingAll] = useState(false);

  async function handleStopChild(childTaskId: string) {
    setStoppingTaskId(childTaskId);
    setError(null);
    try {
      await stopTaskT3Run(childTaskId);
      await load({ quiet: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not stop child T3 session.");
    } finally {
      setStoppingTaskId(null);
    }
  }

  async function handleStopAll() {
    setIsStoppingAll(true);
    setError(null);
    try {
      await stopAllUmbrellaChildren(taskId);
      await load({ quiet: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not stop running children.");
    } finally {
      setIsStoppingAll(false);
    }
  }

  return { stoppingTaskId, isStoppingAll, handleStopChild, handleStopAll };
}

function useSyncFromBaseAction(taskId: string, load: UmbrellaReload, setError: (err: string | null) => void) {
  const [isSyncingFromBase, setIsSyncingFromBase] = useState(false);

  async function handleSyncFromBase() {
    setIsSyncingFromBase(true);
    setError(null);
    try {
      await syncUmbrellaFromBase(taskId);
      await load({ quiet: true });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not sync umbrella from base.");
    } finally {
      setIsSyncingFromBase(false);
    }
  }

  return { isSyncingFromBase, handleSyncFromBase };
}

export function useUmbrellaActions(
  taskId: string,
  load: UmbrellaReload,
  setError: (err: string | null) => void,
  setConfirmingBatch: (value: boolean) => void,
) {
  const batch = useBatchStartAction(taskId, load, setError, setConfirmingBatch);
  const stop = useStopActions(taskId, load, setError);
  const sync = useSyncFromBaseAction(taskId, load, setError);
  return {
    ...batch,
    ...stop,
    ...sync,
    anyActionBusy:
      batch.isStartingBatch || stop.isStoppingAll || stop.stoppingTaskId !== null || sync.isSyncingFromBase,
  };
}

export type UmbrellaActions = ReturnType<typeof useUmbrellaActions>;
