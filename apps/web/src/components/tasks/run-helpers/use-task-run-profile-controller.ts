import { useState } from "react";
import type { RunLevel } from "@bitig/core";
import {
  clearTaskRunProfile,
  saveTaskRunProfile,
  suggestTaskRunProfile,
  type StoredRunProfile,
  type TaskRunProfileResponse,
} from "../../../services/run-orchestration";
import {
  draftFrom,
  formatSuggestNotice,
  NO_LEVEL,
  parseTouches,
  type RunProfileDraft,
} from "./run-profile-control-helpers";

function useProfileActionStatus() {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function runAction(action: () => Promise<string>, failure: string) {
    setIsBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (err) {
      setError(err instanceof Error ? err.message : failure);
    } finally {
      setIsBusy(false);
    }
  }

  return { isBusy, error, notice, runAction };
}

export interface UseTaskRunProfileControllerOptions {
  readonly taskId: string;
  readonly levels: readonly RunLevel[];
  readonly profile: StoredRunProfile | null;
  readonly onChange: (response: TaskRunProfileResponse) => void;
}

export function useTaskRunProfileController({ taskId, levels, profile, onChange }: UseTaskRunProfileControllerOptions) {
  const [draft, setDraft] = useState<RunProfileDraft>(() => draftFrom(profile));
  const [draftSource, setDraftSource] = useState(profile);
  if (draftSource !== profile) {
    setDraftSource(profile);
    setDraft(draftFrom(profile));
  }
  const { isBusy, error, notice, runAction } = useProfileActionStatus();

  function handleSave() {
    void runAction(async () => {
      const levelChanged = (profile?.level ?? NO_LEVEL) !== draft.level;
      const response = await saveTaskRunProfile(taskId, {
        level: draft.level === NO_LEVEL ? null : draft.level,
        selection: draft.selection,
        touches: parseTouches(draft.touchesText),
        parallelSafe: draft.parallelSafe,
        ...(levelChanged ? { effort: null, reason: null, confidence: null } : {}),
      });
      onChange(response);
      return "Run profile saved.";
    }, "Could not save the run profile.");
  }

  function handleClear() {
    void runAction(async () => {
      onChange(await clearTaskRunProfile(taskId));
      return "Run profile cleared.";
    }, "Could not clear the run profile.");
  }

  function handleSuggest() {
    void runAction(async () => {
      const response = await suggestTaskRunProfile(taskId);
      onChange(response);
      return formatSuggestNotice(response, levels);
    }, "Could not get a suggestion from the AI router.");
  }

  return { draft, setDraft, isBusy, error, notice, handleSave, handleClear, handleSuggest };
}
