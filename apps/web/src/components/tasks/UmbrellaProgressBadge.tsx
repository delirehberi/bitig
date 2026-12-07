import { Ban, GitMerge, Hand, ShieldQuestionMark } from "lucide-react";
import { formatUmbrellaProgress, type UmbrellaProgressSummary } from "@bitig/core";

export interface UmbrellaProgressBadgeProps {
  readonly progress: UmbrellaProgressSummary | undefined;
  readonly className?: string | undefined;
  /** Shows up to two roll-up attention chips (needs-you, blocked, awaiting approval); defaults to true. */
  readonly showAttention?: boolean;
}

interface AttentionChip {
  readonly kind: "needs_human" | "blocked" | "pending_approval";
  readonly label: string;
  readonly testId: string;
  readonly className: string;
  readonly icon: "hand" | "ban" | "approval";
}

function buildAttentionChips(progress: UmbrellaProgressSummary): AttentionChip[] {
  const chips: AttentionChip[] = [];
  if (progress.needsHuman > 0) {
    chips.push({
      kind: "needs_human",
      label: `${String(progress.needsHuman)} needs you`,
      testId: "umbrella-attention-needs-human",
      className: "border-accent/30 bg-accent-soft text-accent-ink",
      icon: "hand",
    });
  }
  if (progress.blocked > 0) {
    chips.push({
      kind: "blocked",
      label: `${String(progress.blocked)} blocked`,
      testId: "umbrella-attention-blocked",
      className: "border-danger/30 bg-danger-soft text-danger",
      icon: "ban",
    });
  }
  if (progress.pendingApproval > 0) {
    chips.push({
      kind: "pending_approval",
      label: `${String(progress.pendingApproval)} awaiting approval`,
      testId: "umbrella-attention-pending-approval",
      className: "border-dashed border-rule-strong bg-paper-3 text-ink",
      icon: "approval",
    });
  }
  return chips.slice(0, 2);
}

function umbrellaToneClass(progress: UmbrellaProgressSummary): string {
  if (progress.running > 0) return "border-accent/30 bg-accent-soft text-accent-ink";
  if (progress.merged === progress.total) return "border-ok/30 bg-ok-soft text-ok";
  return "border-rule bg-paper-2 text-ink-2";
}

function buildUmbrellaTitle(progress: UmbrellaProgressSummary, label: string): string {
  const parts = [`Umbrella children: ${label}`];
  if (progress.inProgress > 0) parts.push(`${String(progress.inProgress)} in progress`);
  if (progress.needsHuman > 0) parts.push(`${String(progress.needsHuman)} needs you`);
  if (progress.blocked > 0) parts.push(`${String(progress.blocked)} blocked`);
  if (progress.pendingApproval > 0) parts.push(`${String(progress.pendingApproval)} awaiting approval`);
  return parts.join(" · ");
}

function AttentionChipIcon({ icon }: { readonly icon: AttentionChip["icon"] }) {
  if (icon === "hand") return <Hand size={10} aria-hidden="true" className="shrink-0" />;
  if (icon === "ban") return <Ban size={10} aria-hidden="true" className="shrink-0" />;
  return <ShieldQuestionMark size={10} aria-hidden="true" className="shrink-0" />;
}

/**
 * Compact umbrella progress pill plus up to two attention roll-up chips (needs-you first)
 * for board cards, list rows, and umbrella headers (#BIT-191, #BIT-256).
 * Renders nothing when `progress` is absent or empty.
 */
export function UmbrellaProgressBadge({
  progress,
  className = "",
  showAttention = true,
}: UmbrellaProgressBadgeProps) {
  if (!progress || progress.total === 0) return null;

  const label = formatUmbrellaProgress(progress);
  const toneClass = umbrellaToneClass(progress);
  const attentionChips = showAttention ? buildAttentionChips(progress) : [];

  return (
    <>
      <span
        data-testid="umbrella-progress-badge"
        title={buildUmbrellaTitle(progress, label)}
        className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 font-mono text-2xs font-semibold ${toneClass} ${className}`.trim()}
      >
        {progress.running > 0 && (
          <span
            data-testid="umbrella-running-dot"
            aria-hidden="true"
            className="size-1.5 shrink-0 animate-pulse rounded-full bg-accent"
          />
        )}
        <GitMerge size={11} aria-hidden="true" className="shrink-0" />
        <span>{label}</span>
      </span>
      {attentionChips.map((chip) => (
        <span
          key={chip.kind}
          data-testid={chip.testId}
          data-umbrella-attention={chip.kind}
          className={`inline-flex items-center gap-1 rounded-pill border px-2 py-0.5 text-2xs font-semibold ${chip.className}`}
        >
          <AttentionChipIcon icon={chip.icon} />
          <span>{chip.label}</span>
        </span>
      ))}
    </>
  );
}
