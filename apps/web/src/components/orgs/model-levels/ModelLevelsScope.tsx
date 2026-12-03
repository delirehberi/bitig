import { Save, Sparkles } from "lucide-react";
import type { T3HostConnectionStatus } from "@bitig/core";
import { ModelLevelTable } from "./ModelLevelTable";
import { ProviderOrderEditor } from "./ProviderOrderEditor";
import { useModelLevelGrid } from "./useModelLevelGrid";

/** `<select>` value for the org-wide default scope. */
export const DEFAULT_SCOPE = "";

interface ModelLevelsScopeProps {
  readonly orgSlug: string;
  readonly hosts: readonly T3HostConnectionStatus[];
  readonly scope: string;
  readonly onScope: (scope: string) => void;
}

/** The grid for one scope: a host, or the org-wide default, with suggest and save. */
export function ModelLevelsScope(props: ModelLevelsScopeProps) {
  const hostId = props.scope === DEFAULT_SCOPE ? null : props.scope;
  const { grid, draft, dirty, busy, error, notice, edit, save, suggest } = useModelLevelGrid(props.orgSlug, hostId);
  const disabled = busy !== null || !draft;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <label className="flex flex-col text-2xs font-semibold text-ink-2">
          Scope
          <select
            value={props.scope}
            disabled={busy !== null}
            onChange={(event) => {
              props.onScope(event.target.value);
            }}
            className="mt-1 rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink"
          >
            <option value={DEFAULT_SCOPE}>All hosts (default)</option>
            {props.hosts.map((host) => (
              <option key={host.id} value={host.id}>
                {host.label ?? host.id}
              </option>
            ))}
          </select>
        </label>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={disabled || dirty}
            title={dirty ? "Save or reload your changes first" : undefined}
            onClick={() => {
              void suggest();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-xs font-semibold text-ink-2 hover:bg-paper-3 disabled:opacity-50"
          >
            <Sparkles size={14} aria-hidden="true" />
            {busy === "suggesting" ? "Suggesting…" : "Suggest levels for new models"}
          </button>
          <button
            type="button"
            disabled={disabled || !dirty}
            onClick={() => {
              void save();
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
          >
            <Save size={14} aria-hidden="true" />
            {busy === "saving" ? "Saving…" : "Save model levels"}
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="mb-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </div>
      )}
      {notice && (
        <p role="status" className="m-0 mb-3 text-xs text-ink-2">
          {notice}
        </p>
      )}
      {grid?.catalogError && (
        <p className="m-0 mb-3 text-xs text-ink-3">The host&apos;s model list could not be loaded ({grid.catalogError}); saved levels are shown.</p>
      )}
      {grid && !grid.routerEnabled && (
        <p className="m-0 mb-3 text-xs text-ink-3">The AI router is off, so only models a built-in rule knows get suggestions.</p>
      )}

      {!grid || !draft ? (
        !error && <p className="m-0 text-xs text-ink-3">Loading model levels…</p>
      ) : (
        <>
          {hostId && <ProviderOrderEditor draft={draft} disabled={disabled} onEdit={edit} />}
          <ModelLevelTable draft={draft} levels={grid.levels} catalog={grid.catalog} disabled={disabled} onEdit={edit} />
        </>
      )}
    </>
  );
}
