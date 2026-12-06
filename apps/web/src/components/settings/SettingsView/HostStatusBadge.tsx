import { AlertTriangle, CheckCircle2 } from "lucide-react";
import type { T3HostConnectionStatus } from "@bitig/core";

const DANGER_BADGE_CLASS =
  "inline-flex items-center gap-1.5 rounded-pill border border-danger/30 bg-danger-soft px-3 py-1 text-xs font-semibold text-danger";

export function HostStatusBadge({ host }: { readonly host: T3HostConnectionStatus }) {
  if (host.expired) {
    return (
      <span className={DANGER_BADGE_CLASS}>
        <AlertTriangle size={13} aria-hidden="true" />
        Token expired
      </span>
    );
  }
  if (host.expiringSoon) {
    return (
      <span className={DANGER_BADGE_CLASS}>
        <AlertTriangle size={13} aria-hidden="true" />
        Expiring in {String(host.expiresInDays)}d
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-pill border border-accent/30 bg-accent-soft px-3 py-1 text-xs font-semibold text-accent-ink">
      <CheckCircle2 size={13} aria-hidden="true" />
      Connected ({String(host.expiresInDays)}d left)
    </span>
  );
}
