import { useEffect, useState, type SyntheticEvent } from "react";
import { Save } from "lucide-react";
import { ROLE_TRANSITION_MAX_HOPS_LIMIT, RoleTransitionSettingsSchema } from "@bitig/core";
import { fetchRoleTransitions, saveRoleTransitions } from "../../services/role-transitions";

interface Draft {
  readonly automatic: boolean;
  readonly maxHops: string;
}

function useRoleTransitions(orgSlug: string) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchRoleTransitions(orgSlug, controller.signal)
      .then((settings) => {
        if (controller.signal.aborted) return;
        setDraft({ automatic: settings.automatic, maxHops: String(settings.maxHops) });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Could not load role transitions.");
      });
    return () => {
      controller.abort();
    };
  }, [orgSlug]);

  function edit(next: Draft) {
    setDraft(next);
    setNotice(null);
  }

  function save(current: Draft) {
    setNotice(null);
    const parsed = RoleTransitionSettingsSchema.safeParse({
      automatic: current.automatic,
      maxHops: Number(current.maxHops),
    });
    if (!parsed.success) {
      setError(`Max hops must be a whole number between 1 and ${String(ROLE_TRANSITION_MAX_HOPS_LIMIT)}.`);
      return;
    }
    setIsBusy(true);
    setError(null);
    saveRoleTransitions(orgSlug, parsed.data)
      .then(() => {
        setNotice("Role transitions saved.");
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : "Could not save role transitions.");
      })
      .finally(() => {
        setIsBusy(false);
      });
  }

  return { draft, isBusy, error, notice, edit, save };
}

interface TransitionsFormProps {
  readonly draft: Draft;
  readonly isBusy: boolean;
  readonly notice: string | null;
  readonly onEdit: (next: Draft) => void;
  readonly onSave: (event: SyntheticEvent<HTMLFormElement>) => void;
}

function TransitionsForm({ draft, isBusy, notice, onEdit, onSave }: TransitionsFormProps) {
  return (
    <form
      noValidate
      onSubmit={(event) => {
        onSave(event);
      }}
      className="grid gap-4"
    >
      <label className="flex items-center gap-2 text-xs text-ink-2">
        <input
          type="checkbox"
          checked={draft.automatic}
          onChange={(event) => {
            onEdit({ ...draft, automatic: event.target.checked });
          }}
        />
        Start the next role automatically after a handoff
      </label>
      <label className="grid max-w-xs gap-1 text-xs text-ink-2">
        Max hops per task
        <input
          type="number"
          min={1}
          max={ROLE_TRANSITION_MAX_HOPS_LIMIT}
          value={draft.maxHops}
          onChange={(event) => {
            onEdit({ ...draft, maxHops: event.target.value });
          }}
          className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
        />
      </label>
      {notice ? <p className="m-0 text-xs text-ink-3">{notice}</p> : null}
      <div>
        <button
          type="submit"
          disabled={isBusy}
          className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
        >
          <Save size={14} aria-hidden="true" />
          Save transitions
        </button>
      </div>
    </form>
  );
}

/** Organisation role transitions (#BIT-238, owners only): automatic handoffs and the hop limit. */
export function RoleTransitionsSection({ orgSlug }: { readonly orgSlug: string }) {
  const { draft, isBusy, error, notice, edit, save } = useRoleTransitions(orgSlug);

  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">Role transitions</h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Each role's handoff targets (under Roles) are the allowed transitions. A task that reaches the hop limit,
        bounces between two roles, or is handed to a role with manual autonomy waits for a person.
      </p>
      {error ? (
        <p role="alert" className="m-0 mb-3 text-xs text-danger">
          {error}
        </p>
      ) : null}
      {draft ? (
        <TransitionsForm
          draft={draft}
          isBusy={isBusy}
          notice={notice}
          onEdit={edit}
          onSave={(event) => {
            event.preventDefault();
            save(draft);
          }}
        />
      ) : !error ? (
        <p className="m-0 text-xs text-ink-3">Loading role transitions…</p>
      ) : null}
    </section>
  );
}
