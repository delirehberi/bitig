import { useState } from "react";
import type { ProjectT3Thread, UpdateProjectT3ThreadInput } from "@bitig/core";
import { errorMessage } from "./conversation-model";

/** Rename, pin, archive and distill requests of the open conversation, sharing one busy flag and error. */
export function useThreadManagement(
  onUpdateThread: (patch: UpdateProjectT3ThreadInput) => Promise<ProjectT3Thread>,
) {
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Resolves to false when the request failed; the reason is then in `error`. */
  async function run(request: () => Promise<unknown>, fallback: string): Promise<boolean> {
    setIsUpdating(true);
    setError(null);
    try {
      await request();
      return true;
    } catch (err: unknown) {
      setError(errorMessage(err, fallback));
      return false;
    } finally {
      setIsUpdating(false);
    }
  }

  function update(patch: UpdateProjectT3ThreadInput, fallback: string): Promise<boolean> {
    return run(() => onUpdateThread(patch), fallback);
  }

  function clearError() {
    setError(null);
  }

  return { isUpdating, error, run, update, clearError };
}

export type ThreadManagement = ReturnType<typeof useThreadManagement>;
