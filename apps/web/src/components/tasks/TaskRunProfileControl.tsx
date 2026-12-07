import { useState } from "react";
import { Save, Sparkles, X } from "lucide-react";
import type { RunLevel, T3ModelCapability } from "@bitig/core";
import {
  clearTaskRunProfile,
  saveTaskRunProfile,
  suggestTaskRunProfile,
  type StoredRunProfile,
  type TaskRunProfileResponse,
} from "../../services/run-orchestration";
import { T3ModelPicker } from "./T3ModelPicker";
import {
  draftFrom,
  formatSuggestNotice,
  NO_LEVEL,
  parseTouches,
  type RunProfileDraft,
} from "./run-helpers/run-profile-control-helpers";

interface TaskRunProfileControlProps {
  readonly taskId: string;
  readonly levels: readonly RunLevel[];
  readonly capabilities: readonly T3ModelCapability[];
  readonly profile: StoredRunProfile | null;
  /** Shows the Suggest button; false when the organisation has no AI router configured. */
  readonly routerEnabled: boolean;
  readonly disabled?: boolean | undefined;
  readonly onChange: (response: TaskRunProfileResponse) => void;
}

interface LevelSelectRowProps {
  readonly selectId: string;
  readonly levelKey: string;
  readonly levels: readonly RunLevel[];
  readonly reason: string | undefined;
  readonly disabled: boolean;
  readonly onLevelChange: (level: string) => void;
}

function LevelSelectRow({ selectId, levelKey, levels, reason, disabled, onLevelChange }: LevelSelectRowProps) {
  const isRemovedLevel = levelKey !== NO_LEVEL && !levels.some((level) => level.key === levelKey);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={selectId}>Level</label>
      <select
        id={selectId}
        value={levelKey}
        disabled={disabled}
        onChange={(e) => {
          onLevelChange(e.target.value);
        }}
        className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink disabled:opacity-50"
      >
        <option value={NO_LEVEL}>No level (project default)</option>
        {levels.map((level) => (
          <option key={level.key} value={level.key} title={level.description}>
            {level.label}
          </option>
        ))}
        {isRemovedLevel && <option value={levelKey}>{levelKey} (removed)</option>}
      </select>
      {reason && (
        <span className="text-2xs text-ink-3" title={reason}>
          Why: {reason}
        </span>
      )}
    </div>
  );
}

interface TouchesAndParallelProps {
  readonly touchesId: string;
  readonly draft: RunProfileDraft;
  readonly disabled: boolean;
  readonly onDraftChange: (updater: (prev: RunProfileDraft) => RunProfileDraft) => void;
}

function TouchesAndParallelFields({ touchesId, draft, disabled, onDraftChange }: TouchesAndParallelProps) {
  return (
    <>
      <label htmlFor={touchesId} className="flex flex-col gap-1">
        <span>Touched paths (one glob per line)</span>
        <textarea
          id={touchesId}
          rows={2}
          value={draft.touchesText}
          disabled={disabled}
          placeholder="apps/web/src/**"
          onChange={(e) => {
            onDraftChange((prev) => ({ ...prev, touchesText: e.target.value }));
          }}
          className="rounded-md border border-rule bg-paper px-2 py-1 font-mono text-xs text-ink disabled:opacity-50"
        />
      </label>
      <label className="inline-flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={draft.parallelSafe}
          disabled={disabled}
          onChange={(e) => {
            onDraftChange((prev) => ({ ...prev, parallelSafe: e.target.checked }));
          }}
        />
        <span>Parallel-safe: may run beside sibling tasks whose paths do not overlap</span>
      </label>
    </>
  );
}

interface RunProfileActionBarProps {
  readonly disabled: boolean;
  readonly routerEnabled: boolean;
  readonly hasProfile: boolean;
  readonly onSave: () => void;
  readonly onSuggest: () => void;
  readonly onClear: () => void;
}

function RunProfileActionBar({
  disabled,
  routerEnabled,
  hasProfile,
  onSave,
  onSuggest,
  onClear,
}: RunProfileActionBarProps) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={onSave}
        disabled={disabled}
        className="inline-flex items-center gap-1 rounded-md border border-accent/40 bg-paper px-2.5 py-1 text-2xs font-semibold text-accent-ink hover:bg-accent-soft disabled:opacity-50"
      >
        <Save size={11} aria-hidden="true" />
        Save run profile
      </button>
      {routerEnabled && (
        <button
          type="button"
          onClick={onSuggest}
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs font-semibold text-ink-2 hover:bg-paper-3 disabled:opacity-50"
        >
          <Sparkles size={11} aria-hidden="true" />
          Suggest
        </button>
      )}
      {hasProfile && (
        <button
          type="button"
          onClick={onClear}
          disabled={disabled}
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1 text-2xs text-ink-3 hover:bg-paper-3 disabled:opacity-50"
        >
          <X size={11} aria-hidden="true" />
          Clear
        </button>
      )}
    </div>
  );
}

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

function useTaskRunProfileController({
  taskId,
  levels,
  profile,
  onChange,
}: Pick<TaskRunProfileControlProps, "taskId" | "levels" | "profile" | "onChange">) {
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

function ModelOverrideField({
  idPrefix,
  capabilities,
  selection,
  disabled,
  onSelect,
}: {
  readonly idPrefix: string;
  readonly capabilities: readonly T3ModelCapability[];
  readonly selection: RunProfileDraft["selection"];
  readonly disabled: boolean;
  readonly onSelect: (selection: RunProfileDraft["selection"]) => void;
}) {
  if (capabilities.length === 0) return null;
  return (
    <T3ModelPicker
      idSuffix={`${idPrefix}-override`}
      label="Model override"
      keepLabel="No override (use the level's model)"
      capabilities={capabilities}
      value={selection}
      onChange={onSelect}
      disabled={disabled}
    />
  );
}

/**
 * Run profile of a task in its T3 section (#BIT-188): the level from the organisation's list, an
 * explicit model override, the paths it touches and whether it may run beside siblings. Saving records
 * the profile as set by you, which an agent or the router never overwrites.
 */
export function TaskRunProfileControl({
  taskId,
  levels,
  capabilities,
  profile,
  routerEnabled,
  disabled = false,
  onChange,
}: TaskRunProfileControlProps) {
  const ctrl = useTaskRunProfileController({ taskId, levels, profile, onChange });
  const isLocked = disabled || ctrl.isBusy;
  const idPrefix = `run-profile-${taskId}`;

  return (
    <fieldset
      data-testid="task-run-profile"
      className="m-0 flex flex-col gap-2 rounded-md border border-rule bg-paper p-2.5 text-xs text-ink-2"
    >
      <legend className="px-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">Run profile</legend>
      <LevelSelectRow
        selectId={`${idPrefix}-level`}
        levelKey={ctrl.draft.level}
        levels={levels}
        reason={profile?.reason}
        disabled={isLocked}
        onLevelChange={(level) => {
          ctrl.setDraft((prev) => ({ ...prev, level }));
        }}
      />
      <ModelOverrideField
        idPrefix={idPrefix}
        capabilities={capabilities}
        selection={ctrl.draft.selection}
        disabled={isLocked}
        onSelect={(selection) => {
          ctrl.setDraft((prev) => ({ ...prev, selection }));
        }}
      />
      <TouchesAndParallelFields
        touchesId={`${idPrefix}-touches`}
        draft={ctrl.draft}
        disabled={isLocked}
        onDraftChange={ctrl.setDraft}
      />
      {ctrl.error && (
        <p role="alert" className="m-0 text-2xs text-danger">
          {ctrl.error}
        </p>
      )}
      {ctrl.notice && (
        <p role="status" className="m-0 text-2xs text-ink-3">
          {ctrl.notice}
        </p>
      )}
      <RunProfileActionBar
        disabled={isLocked}
        routerEnabled={routerEnabled}
        hasProfile={Boolean(profile)}
        onSave={ctrl.handleSave}
        onSuggest={ctrl.handleSuggest}
        onClear={ctrl.handleClear}
      />
    </fieldset>
  );
}
