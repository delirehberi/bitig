import { AlertTriangle } from "lucide-react";
import type { T3HostConnectionStatus } from "@bitig/core";
import type { HostActions } from "./useHostActions";
import { formatExpiryDate } from "./utils";

export function HostExpiryAlert({
  host,
  name,
  actions,
}: {
  readonly host: T3HostConnectionStatus;
  readonly name: string;
  readonly actions: HostActions;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
    >
      <div className="flex items-center gap-2">
        <AlertTriangle size={14} aria-hidden="true" />
        <span>
          {host.expired
            ? `OAuth token for ${name} has expired. Reauthorise to launch or control T3 threads on this host.`
            : `OAuth token for ${name} expires in ${String(host.expiresInDays)} day(s) (${formatExpiryDate(host.expiresAt)}). Reauthorise soon to avoid interruption.`}
        </span>
      </div>
      <button
        type="button"
        onClick={() => {
          void actions.reauthorise(host);
        }}
        disabled={actions.isSubmitting}
        className="rounded-md border border-danger/40 bg-paper px-2.5 py-1 text-xs font-semibold text-danger hover:bg-paper-2 disabled:opacity-50"
      >
        Reauthorise now
      </button>
    </div>
  );
}
