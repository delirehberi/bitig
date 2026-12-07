import { MessageSquarePlus } from "lucide-react";
import { RemoteProjectOptions } from "./RemoteProjectOptions";
import { IDEAS_WORKSPACE_SAVING_KEY } from "./useMappingActions";
import type { T3Settings } from "./useT3Settings";
import { ideasWorkspaceValue } from "./utils";

export function IdeasWorkspaceSection({ settings }: { readonly settings: T3Settings }) {
  const { hosts, ideasWorkspace } = settings.data;
  const { savingProjectId, changeIdeasWorkspace } = settings.mappingActions;
  const value = ideasWorkspaceValue(ideasWorkspace);
  return (
    <section
      aria-labelledby="t3-ideas-heading"
      className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-6 shadow-xs"
    >
      <div className="flex flex-col gap-1">
        <h2 id="t3-ideas-heading" className="m-0 flex items-center gap-2 font-display text-lg font-bold text-ink">
          <MessageSquarePlus size={18} aria-hidden="true" className="text-accent-ink" />
          Ideas workspace
        </h2>
        <p className="m-0 text-xs text-ink-2">
          Conversations without a project run in this T3 project, in planning mode. Pick an empty folder such as{" "}
          <code className="font-mono">bitig-ideas</code> so the agent has nothing to change. A project created from an
          idea is not mapped to it.
        </p>
      </div>
      <select
        aria-label="Ideas workspace"
        value={value}
        disabled={savingProjectId === IDEAS_WORKSPACE_SAVING_KEY || !hosts.some((h) => !h.expired)}
        onChange={(e) => {
          void changeIdeasWorkspace(e.target.value);
        }}
        className="max-w-md rounded-md border border-rule bg-paper px-3 py-1.5 text-xs text-ink focus-visible:outline-focus disabled:opacity-50"
      >
        <option value="">Not set</option>
        <RemoteProjectOptions
          hosts={hosts}
          remoteProjectsByHost={settings.remote.remoteProjectsByHost}
          saved={ideasWorkspace ? { ...ideasWorkspace, value } : undefined}
        />
      </select>
    </section>
  );
}
