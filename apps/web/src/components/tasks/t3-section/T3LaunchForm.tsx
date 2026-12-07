import { AlertTriangle, GitBranch, Play } from "lucide-react";
import type { AgentRun, ResolvedRunSelection, RunLevel, T3ModelCapability, T3RuntimeMode } from "@bitig/core";
import { Link } from "../../../routing/Link";
import { hrefFor } from "../../../routing/router";
import type { TaskRunProfileResponse } from "../../../services/run-orchestration";
import { describeResolvedSelection } from "../run-profile-labels";
import { selectionKey, USE_RESOLVED_MODEL } from "./t3-section-helpers";

function LaunchModelSelect({
  capabilities,
  selectedModelKey,
  resolvedSelection,
  onSelectModelKey,
}: {
  readonly capabilities: readonly T3ModelCapability[];
  readonly selectedModelKey: string;
  readonly resolvedSelection: ResolvedRunSelection["selection"];
  readonly onSelectModelKey: (key: string) => void;
}) {
  const resolvedKey = resolvedSelection ? selectionKey(resolvedSelection) : undefined;
  const resolvedLabel = resolvedKey ? capabilities.find((cap) => selectionKey(cap) === resolvedKey)?.label : undefined;
  const defaultOptionText = resolvedSelection
    ? `${resolvedLabel ?? resolvedSelection.model} (resolved)`
    : "Default T3 model";

  return (
    <select
      aria-label="T3 model"
      value={selectedModelKey}
      onChange={(e) => {
        onSelectModelKey(e.target.value);
      }}
      className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink"
    >
      <option value={USE_RESOLVED_MODEL}>{defaultOptionText}</option>
      {capabilities.map((cap) => {
        const key = selectionKey(cap);
        if (resolvedKey && key === resolvedKey) return null;
        return (
          <option key={key} value={key}>
            {cap.displayName ? `${cap.displayName}: ` : ""}
            {cap.label ?? cap.model}
          </option>
        );
      })}
    </select>
  );
}

function RuntimeModeSelect({
  value,
  onChange,
}: {
  readonly value: "" | T3RuntimeMode;
  readonly onChange: (mode: "" | T3RuntimeMode) => void;
}) {
  return (
    <select
      aria-label="T3 permission scope"
      value={value}
      onChange={(e) => {
        onChange(e.target.value as "" | T3RuntimeMode);
      }}
      className="rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink"
    >
      <option value="">Default permissions</option>
      <option value="approval-required">Approval required</option>
      <option value="auto-accept-edits">Auto-accept edits</option>
      <option value="auto">Auto</option>
      <option value="full-access">Full access</option>
    </select>
  );
}

function LaunchOptionsRow({
  useWorktree,
  selectedRuntimeMode,
  selectedModelKey,
  capabilities,
  resolvedSelection,
  onWorktreeChange,
  onRuntimeModeChange,
  onSelectModelKey,
}: {
  readonly useWorktree: boolean;
  readonly selectedRuntimeMode: "" | T3RuntimeMode;
  readonly selectedModelKey: string;
  readonly capabilities: readonly T3ModelCapability[];
  readonly resolvedSelection: ResolvedRunSelection["selection"];
  readonly onWorktreeChange: (checked: boolean) => void;
  readonly onRuntimeModeChange: (mode: "" | T3RuntimeMode) => void;
  readonly onSelectModelKey: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-ink-2">
      <label className="inline-flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={useWorktree}
          onChange={(e) => {
            onWorktreeChange(e.target.checked);
          }}
        />
        <GitBranch size={12} aria-hidden="true" />
        <span>Isolated git worktree</span>
      </label>

      <RuntimeModeSelect value={selectedRuntimeMode} onChange={onRuntimeModeChange} />

      {capabilities.length > 0 && (
        <LaunchModelSelect
          capabilities={capabilities}
          selectedModelKey={selectedModelKey}
          resolvedSelection={resolvedSelection}
          onSelectModelKey={onSelectModelKey}
        />
      )}
    </div>
  );
}

function formatModelSourceText(
  selectedModelKey: string,
  resolved: ResolvedRunSelection,
  levels: readonly RunLevel[],
): string {
  if (selectedModelKey !== USE_RESOLVED_MODEL) {
    return "One-run override: the task's run profile is unchanged.";
  }
  const base = describeResolvedSelection(resolved, levels);
  return resolved.skippedReason ? `${base} (${resolved.skippedReason})` : base;
}

export interface T3LaunchFormProps {
  readonly gateReason: string | null;
  readonly showSettingsLink: boolean;
  readonly useWorktree: boolean;
  readonly selectedRuntimeMode: "" | T3RuntimeMode;
  readonly selectedModelKey: string;
  readonly capabilities: readonly T3ModelCapability[];
  readonly runProfile: TaskRunProfileResponse | null;
  readonly levels: readonly RunLevel[];
  readonly visibleRootBusyRun: AgentRun | null;
  readonly canStart: boolean;
  readonly onWorktreeChange: (checked: boolean) => void;
  readonly onRuntimeModeChange: (mode: "" | T3RuntimeMode) => void;
  readonly onSelectModelKey: (key: string) => void;
  readonly onStart: () => void;
}

function RootCheckoutBusyNotice() {
  return (
    <div role="status" className="flex flex-wrap items-center gap-1.5 text-xs text-ink-2">
      <AlertTriangle size={12} aria-hidden="true" />
      <span>
        Another task&apos;s T3 session is active in this project&apos;s root checkout. Use an isolated git worktree, or
        wait until it finishes.
      </span>
    </div>
  );
}

export function T3LaunchForm(props: T3LaunchFormProps) {
  return (
    <div className="flex flex-col gap-2.5">
      {props.gateReason ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
          <span>{props.gateReason}</span>
          {props.showSettingsLink && (
            <Link href={hrefFor({ name: "settings" })} className="text-xs font-semibold text-accent-ink underline">
              Open Settings
            </Link>
          )}
        </div>
      ) : (
        <LaunchOptionsRow
          useWorktree={props.useWorktree}
          selectedRuntimeMode={props.selectedRuntimeMode}
          selectedModelKey={props.selectedModelKey}
          capabilities={props.capabilities}
          resolvedSelection={props.runProfile?.resolved.selection}
          onWorktreeChange={props.onWorktreeChange}
          onRuntimeModeChange={props.onRuntimeModeChange}
          onSelectModelKey={props.onSelectModelKey}
        />
      )}

      {!props.gateReason && props.runProfile && (
        <p data-testid="t3-model-source" className="m-0 text-2xs text-ink-3">
          {formatModelSourceText(props.selectedModelKey, props.runProfile.resolved, props.levels)}
        </p>
      )}

      {!props.gateReason && props.visibleRootBusyRun && <RootCheckoutBusyNotice />}

      <div>
        <button
          type="button"
          disabled={!props.canStart}
          onClick={props.onStart}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Play size={13} aria-hidden="true" />
          Start in T3
        </button>
      </div>
    </div>
  );
}
