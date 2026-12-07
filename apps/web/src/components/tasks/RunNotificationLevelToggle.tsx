import { useRef, useState } from "react";
import { Bell, BellOff, BellRing } from "lucide-react";
import {
  DEFAULT_RUN_NOTIFICATION_LEVEL,
  RUN_NOTIFICATION_LEVELS,
  RUN_NOTIFICATION_LEVEL_DESCRIPTIONS,
  RUN_NOTIFICATION_LEVEL_LABELS,
  resolveRunNotificationLevel,
  type RunNotificationLevel,
} from "@bitig/core";

export interface RunNotificationLevelToggleProps {
  /** Per-task override, or `undefined` when inheriting the project default. */
  readonly value: RunNotificationLevel | undefined;
  /** Project default level (falls back to `DEFAULT_RUN_NOTIFICATION_LEVEL` when unset). */
  readonly projectDefault?: RunNotificationLevel | undefined;
  /** Called with the chosen level, or `null` to reset back to the project default. */
  readonly onChange: (level: RunNotificationLevel | null) => unknown;
  /** Controls the accessible label and test ID so task-header and run-header toggles stay distinct. */
  readonly placement: "task-header" | "run-header";
  /** Compact variant for inline run headers. */
  readonly size?: "sm" | "xs" | undefined;
  readonly disabled?: boolean | undefined;
}

const TONE_CLASSES: Record<RunNotificationLevel, string> = {
  silent: "border-rule bg-paper-3 text-ink-3",
  blocked_only: "border-rule bg-paper-2 text-ink-2",
  milestones: "border-accent/30 bg-accent-soft text-accent-ink",
};

function LevelIcon({ level, size }: { readonly level: RunNotificationLevel; readonly size: number }) {
  if (level === "silent") return <BellOff size={size} aria-hidden="true" className="shrink-0" />;
  if (level === "milestones") return <BellRing size={size} aria-hidden="true" className="shrink-0" />;
  return <Bell size={size} aria-hidden="true" className="shrink-0" />;
}

function useOptimisticOverride(
  value: RunNotificationLevel | undefined,
  onChange: (level: RunNotificationLevel | null) => unknown,
) {
  const [pending, setPending] = useState<{
    readonly seq: number;
    readonly value: RunNotificationLevel | undefined;
  } | null>(null);
  const latestSeq = useRef(0);

  function selectLevel(nextRaw: string) {
    const nextPatch: RunNotificationLevel | null =
      nextRaw === "" ? null : (nextRaw as RunNotificationLevel);
    const seq = ++latestSeq.current;
    setPending({ seq, value: nextPatch ?? undefined });
    void Promise.resolve()
      .then(() => onChange(nextPatch))
      .catch(() => undefined)
      .finally(() => {
        if (latestSeq.current === seq) {
          setPending(null);
        }
      });
  }

  return { displayedOverride: pending ? pending.value : value, selectLevel };
}

function buildTogglePresentation(
  placement: "task-header" | "run-header",
  size: "sm" | "xs",
  effectiveLevel: RunNotificationLevel,
  isInherited: boolean,
) {
  const ariaLabel = placement === "task-header" ? "Task run notifications" : "Run notifications";
  const description = RUN_NOTIFICATION_LEVEL_DESCRIPTIONS[effectiveLevel];
  const suffix = isInherited ? " (project default)" : "";
  const title = `Run notifications: ${RUN_NOTIFICATION_LEVEL_LABELS[effectiveLevel]} — ${description}${suffix}`;
  const iconSize = size === "xs" ? 11 : 12;
  const paddingClass = size === "xs" ? "min-h-7 px-2 py-0.5 sm:min-h-0" : "min-h-7 px-2.5 py-0.5 sm:min-h-0";
  return { ariaLabel, title, iconSize, paddingClass };
}

/**
 * Compact per-task run notification level toggle (#BIT-290).
 *
 * Uses a native `<select>` inside a pill so it works reliably on touch devices, inside scrollable
 * modals/threads, and with keyboard navigation without portal clipping.
 */
export function RunNotificationLevelToggle({
  value,
  projectDefault,
  onChange,
  placement,
  size = "sm",
  disabled = false,
}: RunNotificationLevelToggleProps) {
  const { displayedOverride, selectLevel } = useOptimisticOverride(value, onChange);
  const resolvedProjectDefault = projectDefault ?? DEFAULT_RUN_NOTIFICATION_LEVEL;
  const effectiveLevel = resolveRunNotificationLevel(projectDefault, displayedOverride);
  const isInherited = displayedOverride === undefined;
  const { ariaLabel, title, iconSize, paddingClass } = buildTogglePresentation(
    placement,
    size,
    effectiveLevel,
    isInherited,
  );

  return (
    <span
      data-testid={`notification-level-toggle-${placement}`}
      data-level={effectiveLevel}
      data-inherited={isInherited ? "true" : "false"}
      title={title}
      onClick={(e) => {
        e.stopPropagation();
      }}
      className={`inline-flex max-w-full items-center gap-1 rounded-pill border text-2xs font-semibold transition-colors focus-within:outline-focus ${paddingClass} ${TONE_CLASSES[effectiveLevel]}`}
    >
      <LevelIcon level={effectiveLevel} size={iconSize} />
      <select
        aria-label={ariaLabel}
        value={displayedOverride ?? ""}
        disabled={disabled}
        onChange={(e) => {
          selectLevel(e.target.value);
        }}
        className="min-w-0 max-w-full cursor-pointer bg-transparent pr-1 text-2xs font-semibold text-current focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
      >
        <option value="">Default ({RUN_NOTIFICATION_LEVEL_LABELS[resolvedProjectDefault]})</option>
        {RUN_NOTIFICATION_LEVELS.map((level) => (
          <option key={level} value={level}>
            {RUN_NOTIFICATION_LEVEL_LABELS[level]}
          </option>
        ))}
      </select>
    </span>
  );
}
