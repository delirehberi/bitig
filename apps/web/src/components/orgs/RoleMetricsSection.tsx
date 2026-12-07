import { useEffect, useState, type SyntheticEvent } from "react";
import { fetchRoleMetrics, type RoleVersionMetrics } from "../../services/role-metrics";

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const PERCENT = 100;

function formatElapsed(elapsedMs: number | null): string {
  if (elapsedMs === null) return "—";
  const totalSeconds = Math.round(elapsedMs / MS_PER_SECOND);
  if (totalSeconds < SECONDS_PER_MINUTE) return `${String(totalSeconds)}s`;
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  return `${String(minutes)}m ${String(totalSeconds % SECONDS_PER_MINUTE)}s`;
}

function useRoleMetrics(orgSlug: string) {
  const [label, setLabel] = useState<string | undefined>(undefined);
  const [roles, setRoles] = useState<RoleVersionMetrics[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchRoleMetrics(orgSlug, label, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        setError(null);
        setRoles(response.roles);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load role metrics.");
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug, label]);

  function applyLabel(draft: string) {
    const trimmed = draft.trim();
    setRoles(null);
    setLabel(trimmed === "" ? undefined : trimmed);
  }

  return { label, roles, error, applyLabel };
}

function MetricsFilter({ onApply }: { readonly onApply: (label: string) => void }) {
  const [draftLabel, setDraftLabel] = useState("");

  function applyFilter(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    onApply(draftLabel);
  }

  return (
    <form onSubmit={applyFilter} className="mb-4 flex items-end gap-2">
      <label className="grid gap-1 text-xs text-ink-2">
        Task label
        <input
          type="text"
          value={draftLabel}
          onChange={(event) => {
            setDraftLabel(event.target.value);
          }}
          placeholder="All tasks"
          className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
        />
      </label>
      <button type="submit" className="rounded bg-ink px-3 py-1.5 text-xs text-paper">
        Apply
      </button>
    </form>
  );
}

const COLUMNS = ["Role", "Version", "Runs", "Bounce rate", "Avg time"] as const;

function MetricsTable({ roles }: { readonly roles: readonly RoleVersionMetrics[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs text-ink-2">
        <thead>
          <tr className="border-b border-rule text-ink-3">
            {COLUMNS.map((column) => (
              <th key={column} scope="col" className="py-2 pr-3 font-medium last:pr-0">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {roles.map((row) => (
            <tr key={`${row.roleId}:${String(row.roleTemplateVersion)}`} className="border-b border-rule/60">
              <td className="py-2 pr-3 text-ink">{row.slug}</td>
              <td className="py-2 pr-3">
                {row.roleTemplateVersion === null ? "—" : `v${String(row.roleTemplateVersion)}`}
              </td>
              <td className="py-2 pr-3">{row.runs}</td>
              <td className="py-2 pr-3">{`${String(Math.round(row.bounceRate * PERCENT))}% (${String(row.bounces)})`}</td>
              <td className="py-2">{formatElapsed(row.avgElapsedMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MetricsResults({ label, roles, error }: Omit<ReturnType<typeof useRoleMetrics>, "applyLabel">) {
  if (roles === null) {
    return error ? null : <p className="m-0 text-xs text-ink-3">Loading role metrics…</p>;
  }
  if (roles.length === 0) {
    return <p className="m-0 text-xs text-ink-3">No finished role runs yet{label ? ` for label “${label}”` : ""}.</p>;
  }
  return <MetricsTable roles={roles} />;
}

/** Organisation role metrics (#BIT-241): bounce rate and time per role and role version. */
export function RoleMetricsSection({ orgSlug }: { readonly orgSlug: string }) {
  const { applyLabel, ...results } = useRoleMetrics(orgSlug);

  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">Role metrics</h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Finished runs per role and role version. A bounce is a review that sent the run&apos;s work back; its reason is
        offered to project memory as a gotcha. Cost is not shown: T3 run summaries do not report tokens or cost yet.
      </p>
      <MetricsFilter onApply={applyLabel} />
      {results.error ? (
        <p role="alert" className="m-0 mb-3 text-xs text-danger">
          {results.error}
        </p>
      ) : null}
      <MetricsResults {...results} />
    </section>
  );
}
