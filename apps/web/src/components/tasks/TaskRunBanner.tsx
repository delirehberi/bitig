import type { ReactNode } from "react";
import { AlertTriangle, Info, ShieldAlert } from "lucide-react";

type TaskRunBannerTone = "info" | "warning" | "danger";

type TaskRunBannerActionVariant = "primary" | "secondary" | "danger";

/** Declarative action button rendered inside `TaskRunBanner` (reusable by failover and #BIT-312 failure actions). */
export interface TaskRunBannerAction {
  readonly id: string;
  readonly label: string;
  readonly onClick: () => void;
  readonly variant?: TaskRunBannerActionVariant | undefined;
  readonly disabled?: boolean | undefined;
}

export interface TaskRunBannerProps {
  readonly tone: TaskRunBannerTone;
  readonly title: string;
  readonly message?: string | undefined;
  /** Optional raw error or diagnostic text, shown inside a collapsed `<details>` disclosure (#BIT-312). */
  readonly details?: string | undefined;
  readonly detailsLabel?: string | undefined;
  readonly actions?: readonly TaskRunBannerAction[] | undefined;
  /** Optional slot for inline controls such as a model picker ("Continue on …"). */
  readonly children?: ReactNode;
  readonly testId?: string | undefined;
  readonly className?: string | undefined;
}

const TONE_CLASSES: Record<TaskRunBannerTone, string> = {
  info: "border-accent/30 bg-accent-soft text-accent-ink",
  warning: "border-amber-500/40 bg-amber-500/10 text-ink",
  danger: "border-danger/30 bg-danger-soft text-danger",
};

const ICON_CLASSES: Record<TaskRunBannerTone, string> = {
  info: "text-accent-ink",
  warning: "text-amber-600 dark:text-amber-400",
  danger: "text-danger",
};

const ACTION_CLASSES: Record<TaskRunBannerActionVariant, string> = {
  primary:
    "border-accent bg-accent text-paper hover:bg-accent-ink",
  secondary:
    "border-rule bg-paper text-ink hover:bg-paper-3",
  danger:
    "border-danger/40 bg-paper text-danger hover:bg-danger-soft",
};

function BannerIcon({ tone }: { readonly tone: TaskRunBannerTone }) {
  const className = `mt-0.5 shrink-0 ${ICON_CLASSES[tone]}`;
  if (tone === "danger") return <ShieldAlert size={14} aria-hidden="true" className={className} />;
  if (tone === "warning") return <AlertTriangle size={14} aria-hidden="true" className={className} />;
  return <Info size={14} aria-hidden="true" className={className} />;
}

interface BannerFooterProps {
  readonly actions: readonly TaskRunBannerAction[] | undefined;
  readonly children: ReactNode;
}

function BannerFooter({ actions, children }: BannerFooterProps) {
  if (!actions?.length && !children) return null;
  return (
    <div className="flex flex-wrap items-center gap-2 pt-0.5">
      {actions?.map((action) => {
        const variant = action.variant ?? "secondary";
        return (
          <button
            key={action.id}
            type="button"
            onClick={action.onClick}
            disabled={action.disabled}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-2xs font-semibold transition-colors disabled:opacity-50 ${ACTION_CLASSES[variant]}`}
          >
            {action.label}
          </button>
        );
      })}
      {children}
    </div>
  );
}

/**
 * Shared run status banner for failover/paused runs (#BIT-301) and run failure explanations (#BIT-312).
 * Supports tone-styled title/message, collapsible raw details, declarative action buttons, and an
 * optional inline slot for pickers like "Continue on …".
 */
export function TaskRunBanner({
  tone,
  title,
  message,
  details,
  detailsLabel = "Details",
  actions,
  children,
  testId = "task-run-banner",
  className = "",
}: TaskRunBannerProps) {
  return (
    <div
      data-testid={testId}
      data-tone={tone}
      role={tone === "danger" ? "alert" : "status"}
      className={`flex flex-col gap-2 rounded-md border px-2.5 py-2 text-xs ${TONE_CLASSES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2">
        <BannerIcon tone={tone} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="m-0 font-semibold leading-snug">{title}</p>
          {message && <p className="m-0 text-2xs leading-relaxed opacity-90">{message}</p>}
        </div>
      </div>

      {details && (
        <details className="rounded border border-current/15 bg-paper/70 px-2 py-1 text-2xs text-ink-2">
          <summary className="cursor-pointer select-none font-medium text-ink">{detailsLabel}</summary>
          <pre className="mt-1.5 mb-0 max-h-40 overflow-auto whitespace-pre-wrap break-words font-mono text-2xs">
            {details}
          </pre>
        </details>
      )}

      <BannerFooter actions={actions}>{children}</BannerFooter>
    </div>
  );
}
