import { useState } from "react";
import { RefreshCw } from "lucide-react";
import type { AgentRun, RunLevel, RunNotificationLevel, T3ModelCapability } from "@bitig/core";
import type { StoredRunProfile, TaskRunProfileResponse } from "../../../services/run-orchestration";
import { RailSectionToggle } from "../RailSectionToggle";
import { RunLevelChip } from "../RunLevelChip";
import { RunNotificationLevelToggle } from "../RunNotificationLevelToggle";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../t3-run-state";
import { TaskRunProfileControl } from "../TaskRunProfileControl";

export function T3SectionTopRow({
  profile,
  levels,
  run,
  taskNotificationLevel,
  projectNotificationLevel,
  isBusy,
  onNotificationLevelChange,
  onRefresh,
}: {
  readonly profile: StoredRunProfile | null | undefined;
  readonly levels: readonly RunLevel[];
  readonly run: AgentRun | null;
  readonly taskNotificationLevel: RunNotificationLevel | undefined;
  readonly projectNotificationLevel: RunNotificationLevel | undefined;
  readonly isBusy: boolean;
  readonly onNotificationLevelChange: ((level: RunNotificationLevel | null) => unknown) | undefined;
  readonly onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <RunLevelChip profile={profile} levels={levels} />
      {run && (
        <T3RunHeaderActions
          run={run}
          taskNotificationLevel={taskNotificationLevel}
          projectNotificationLevel={projectNotificationLevel}
          isBusy={isBusy}
          onNotificationLevelChange={onNotificationLevelChange}
          onRefresh={onRefresh}
        />
      )}
    </div>
  );
}

function T3RunHeaderActions({
  run,
  taskNotificationLevel,
  projectNotificationLevel,
  isBusy,
  onNotificationLevelChange,
  onRefresh,
}: {
  readonly run: AgentRun;
  readonly taskNotificationLevel: RunNotificationLevel | undefined;
  readonly projectNotificationLevel: RunNotificationLevel | undefined;
  readonly isBusy: boolean;
  readonly onNotificationLevelChange: ((level: RunNotificationLevel | null) => unknown) | undefined;
  readonly onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        data-testid="t3-thread-chip"
        className={`inline-flex items-center gap-1.5 rounded-pill border px-2.5 py-0.5 text-2xs font-semibold ${STATE_BADGE_CLASSES[run.state]}`}
      >
        <span>
          T3 thread · {STATE_LABELS[run.state]}
          {run.model ? ` · ${run.model}` : ""}
        </span>
      </span>
      {onNotificationLevelChange && (
        <RunNotificationLevelToggle
          placement="run-header"
          size="xs"
          value={taskNotificationLevel}
          projectDefault={projectNotificationLevel}
          onChange={onNotificationLevelChange}
        />
      )}
      <button
        type="button"
        onClick={onRefresh}
        disabled={isBusy}
        aria-label="Refresh T3 thread status"
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-0.5 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        <RefreshCw size={11} aria-hidden="true" />
        Refresh
      </button>
    </div>
  );
}

export function CollapsibleRunProfileSection({
  taskId,
  levels,
  capabilities,
  runProfile,
  disabled,
  onChange,
}: {
  readonly taskId: string;
  readonly levels: readonly RunLevel[];
  readonly capabilities: readonly T3ModelCapability[];
  readonly runProfile: TaskRunProfileResponse;
  readonly disabled: boolean;
  readonly onChange: (res: TaskRunProfileResponse) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <RailSectionToggle
        expanded={open}
        controlsId="task-run-profile-body"
        onToggle={() => {
          setOpen((prev) => !prev);
        }}
      >
        Run profile
      </RailSectionToggle>
      <div id="task-run-profile-body" hidden={!open} className="mt-2">
        <TaskRunProfileControl
          taskId={taskId}
          levels={levels}
          capabilities={capabilities}
          profile={runProfile.profile}
          routerEnabled={runProfile.routerEnabled}
          disabled={disabled}
          onChange={onChange}
        />
      </div>
    </div>
  );
}
