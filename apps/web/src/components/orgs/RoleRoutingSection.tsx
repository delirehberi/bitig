import { useEffect, useState, type SyntheticEvent } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import { ROLE_ROUTING_LABEL_MAX, ROLE_ROUTING_PROJECT_ID_MAX, ROLE_TEMPLATE_SEEDS } from "@bitig/core";
import { fetchRoleRouting, saveRoleRouting } from "../../services/role-routing";
import {
  NEW_RULE,
  THRESHOLD_MAX,
  THRESHOLD_MIN,
  draftFrom,
  settingsFrom,
  type Draft,
  type RuleDraft,
} from "./role-routing-draft";

interface RoleRoutingSectionProps {
  readonly orgSlug: string;
}

const THRESHOLD_STEP = "0.05";

interface RuleTextFieldProps {
  readonly label: string;
  readonly maxLength: number;
  readonly value: string;
  readonly onChange: (value: string) => void;
}

function RuleTextField({ label, maxLength, value, onChange }: RuleTextFieldProps) {
  return (
    <label className="grid gap-1 text-xs text-ink-2">
      {label}
      <input
        type="text"
        maxLength={maxLength}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
      />
    </label>
  );
}

interface RuleRowProps {
  readonly rule: RuleDraft;
  readonly position: number;
  readonly onPatch: (next: Partial<RuleDraft>) => void;
  readonly onRemove: () => void;
}

function RuleRow({ rule, position, onPatch, onRemove }: RuleRowProps) {
  return (
    <div className="grid gap-2 rounded border border-rule p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
      <RuleTextField
        label="Label"
        maxLength={ROLE_ROUTING_LABEL_MAX}
        value={rule.label}
        onChange={(label) => {
          onPatch({ label });
        }}
      />
      <RuleTextField
        label="Project ID"
        maxLength={ROLE_ROUTING_PROJECT_ID_MAX}
        value={rule.projectId}
        onChange={(projectId) => {
          onPatch({ projectId });
        }}
      />
      <label className="grid gap-1 text-xs text-ink-2">
        Role
        <select
          value={rule.roleSlug}
          onChange={(event) => {
            onPatch({ roleSlug: event.target.value });
          }}
          className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
        >
          {ROLE_TEMPLATE_SEEDS.map((seed) => (
            <option key={seed.slug} value={seed.slug}>
              {seed.content.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        aria-label={`Remove rule ${String(position + 1)}`}
        onClick={() => {
          onRemove();
        }}
        className="self-end rounded border border-rule p-2 text-ink-2 hover:text-danger"
      >
        <Trash2 size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

function useRoleRouting(orgSlug: string) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchRoleRouting(orgSlug, controller.signal)
      .then((settings) => {
        if (controller.signal.aborted) return;
        setDraft(draftFrom(settings));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load role routing.");
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug]);

  function edit(change: (current: Draft) => Draft) {
    setDraft((prev) => (prev ? change(prev) : prev));
    setNotice(null);
  }

  function save(current: Draft) {
    const outcome = settingsFrom(current);
    setNotice(null);
    if ("problem" in outcome) {
      setError(outcome.problem);
      return;
    }
    setIsBusy(true);
    setError(null);
    saveRoleRouting(orgSlug, outcome.settings)
      .then((saved) => {
        setDraft(draftFrom(saved));
        setNotice("Role routing saved.");
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not save role routing.");
      })
      .finally(() => {
        setIsBusy(false);
      });
  }

  return { draft, isBusy, error, notice, edit, save };
}

type RoleRouting = ReturnType<typeof useRoleRouting>;

function RuleList({ draft, edit }: { readonly draft: Draft; readonly edit: RoleRouting["edit"] }) {
  return (
    <>
      <div className="grid gap-3">
        {draft.rules.map((rule, position) => (
          <RuleRow
            key={position}
            rule={rule}
            position={position}
            onPatch={(next) => {
              edit((current) => ({
                ...current,
                rules: current.rules.map((item, index) => (index === position ? { ...item, ...next } : item)),
              }));
            }}
            onRemove={() => {
              edit((current) => ({ ...current, rules: current.rules.filter((_, index) => index !== position) }));
            }}
          />
        ))}
      </div>

      <div>
        <button
          type="button"
          onClick={() => {
            edit((current) => ({ ...current, rules: [...current.rules, NEW_RULE] }));
          }}
          className="inline-flex items-center gap-2 rounded border border-rule px-3 py-1.5 text-xs text-ink-2"
        >
          <Plus size={14} aria-hidden="true" />
          Add rule
        </button>
      </div>
    </>
  );
}

function RoutingForm({ draft, isBusy, error, notice, edit, save }: RoleRouting & { readonly draft: Draft }) {
  function handleSave(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    save(draft);
  }

  return (
    <form onSubmit={handleSave} className="grid gap-4">
      <label className="grid max-w-xs gap-1 text-xs text-ink-2">
        Confidence threshold
        <input
          type="number"
          min={THRESHOLD_MIN}
          max={THRESHOLD_MAX}
          step={THRESHOLD_STEP}
          value={draft.threshold}
          onChange={(event) => {
            const threshold = event.target.value;
            edit((current) => ({ ...current, threshold }));
          }}
          className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
        />
      </label>

      <RuleList draft={draft} edit={edit} />

      {error ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {error}
        </p>
      ) : null}
      {notice ? <p className="m-0 text-xs text-ink-3">{notice}</p> : null}

      <div>
        <button
          type="submit"
          disabled={isBusy}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          <Save size={14} aria-hidden="true" />
          Save routing
        </button>
      </div>
    </form>
  );
}

/**
 * Organisation role routing (#BIT-236, owners only): rules that send new tasks to a role by label or
 * project, and the confidence a model answer needs before its role is used.
 */
export function RoleRoutingSection({ orgSlug }: RoleRoutingSectionProps) {
  const routing = useRoleRouting(orgSlug);
  const { draft, error } = routing;

  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">Role routing</h2>
      {draft ? (
        <>
          <p className="m-0 mb-4 text-xs text-ink-3">
            New tasks go to the first rule that matches. When none does, a model picks a role; an answer below the
            threshold goes to the project manager.
          </p>
          <RoutingForm {...routing} draft={draft} />
        </>
      ) : error ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {error}
        </p>
      ) : (
        <p className="m-0 text-xs text-ink-3">Loading role routing…</p>
      )}
    </section>
  );
}
