import { Pencil, RefreshCw, Unlink } from "lucide-react";
import type { T3HostConnectionStatus } from "@bitig/core";
import { HostStatusBadge } from "./HostStatusBadge";
import type { HostActions } from "./useHostActions";

interface HostButtonsProps {
  readonly host: T3HostConnectionStatus;
  readonly name: string;
  readonly actions: HostActions;
  readonly onEdit: () => void;
}

function HostButtons({ host, name, actions, onEdit }: HostButtonsProps) {
  const { isSubmitting, reauthorise, disconnect } = actions;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <HostStatusBadge host={host} />
      <button
        type="button"
        onClick={() => {
          onEdit();
        }}
        disabled={isSubmitting}
        aria-label={`Edit ${name}`}
        className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2.5 py-1.5 text-xs font-semibold text-ink-2 hover:bg-paper-3 disabled:opacity-50"
      >
        <Pencil size={12} aria-hidden="true" />
        Edit
      </button>
      <button
        type="button"
        onClick={() => {
          void reauthorise(host);
        }}
        disabled={isSubmitting}
        aria-label={`Reauthorise ${name}`}
        className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:opacity-50"
      >
        <RefreshCw size={13} aria-hidden="true" />
        Reauthorise
      </button>
      <button
        type="button"
        onClick={() => {
          void disconnect(host);
        }}
        disabled={isSubmitting}
        aria-label={`Disconnect ${name}`}
        className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper px-3 py-1.5 text-xs font-semibold text-danger transition-colors hover:bg-danger-soft disabled:opacity-50"
      >
        <Unlink size={13} aria-hidden="true" />
        Disconnect
      </button>
    </div>
  );
}

export function HostCardHeader(props: HostButtonsProps) {
  const { host, name } = props;
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="m-0 font-display text-sm font-bold text-ink">{name}</h3>
          <span className="rounded-xs border border-rule bg-paper px-1.5 py-0.5 font-mono text-2xs text-ink-3">
            {host.kind === "container" ? "Container host" : "User host"}
          </span>
        </div>
        {host.label && (
          <p className="m-0 font-mono text-xs text-ink-2">{host.mcpUrl}</p>
        )}
      </div>

      <HostButtons {...props} />
    </div>
  );
}
