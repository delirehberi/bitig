import { ExternalLink } from "lucide-react";
import { ConnectHostFields } from "./ConnectHostFields";
import { useConnectHostForm } from "./useConnectHostForm";
import type { HostActions } from "./useHostActions";

export function ConnectHostForm({
  hasConnectedHost,
  isLoading,
  actions,
}: {
  readonly hasConnectedHost: boolean;
  readonly isLoading: boolean;
  readonly actions: HostActions;
}) {
  const form = useConnectHostForm(actions.connect);
  return (
    <form onSubmit={form.submit} className="flex flex-col gap-3 border-t border-rule pt-4">
      <h3 className="m-0 font-display text-xs font-bold uppercase tracking-wider text-ink-2">
        {hasConnectedHost ? "Connect another T3 host" : "Connect a T3 host"}
      </h3>

      <ConnectHostFields form={form} />

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={actions.isSubmitting || isLoading}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:opacity-50"
        >
          <ExternalLink size={14} aria-hidden="true" />
          Connect T3
        </button>
      </div>
    </form>
  );
}
