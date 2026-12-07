import { useEffect, useState, type SyntheticEvent } from "react";
import { Plus, Save, Trash2 } from "lucide-react";
import {
  ROLE_ROUTING_LABEL_MAX,
  ROLE_ROUTING_PROJECT_ID_MAX,
  ROLE_TEMPLATE_SEEDS,
  RoleRoutingSettingsSchema,
  type RoleRoutingSettings,
} from "@bitig/core";
import { fetchRoleRouting, saveRoleRouting } from "../../services/role-routing";

interface RoleRoutingSectionProps {
  readonly orgSlug: string;
}

interface RuleDraft {
  readonly label: string;
  readonly projectId: string;
  readonly roleSlug: string;
}

interface Draft {
  readonly threshold: string;
  readonly rules: readonly RuleDraft[];
}

const THRESHOLD_MIN = 0;
const THRESHOLD_MAX = 1;
const THRESHOLD_STEP = "0.05";
const FALLBACK_ROLE_SLUG = ROLE_TEMPLATE_SEEDS[0]?.slug ?? "";

function draftFrom(settings: RoleRoutingSettings): Draft {
  return {
    threshold: String(settings.confidenceThreshold),
    rules: settings.rules.map((rule) => ({
      label: rule.label ?? "",
      projectId: rule.projectId ?? "",
      roleSlug: rule.roleSlug,
    })),
  };
}

/** Returns the settings to save, or the first problem the user must fix before saving. */
function settingsFrom(draft: Draft): { readonly settings: RoleRoutingSettings } | { readonly problem: string } {
  const confidenceThreshold = Number(draft.threshold);
  const thresholdIsValid =
    draft.threshold.trim() !== "" &&
    Number.isFinite(confidenceThreshold) &&
    confidenceThreshold >= THRESHOLD_MIN &&
    confidenceThreshold <= THRESHOLD_MAX;
  if (!thresholdIsValid) {
    return {
      problem: `The confidence threshold must be a number between ${String(THRESHOLD_MIN)} and ${String(THRESHOLD_MAX)}.`,
    };
  }
  const rules: RoleRoutingSettings["rules"][number][] = [];
  for (const [position, rule] of draft.rules.entries()) {
    const label = rule.label.trim();
    const projectId = rule.projectId.trim();
    if (label === "" && projectId === "") {
      return { problem: `Rule ${String(position + 1)} needs a label, a project, or both.` };
    }
    rules.push({
      roleSlug: rule.roleSlug,
      ...(label !== "" ? { label } : {}),
      ...(projectId !== "" ? { projectId } : {}),
    });
  }
  const parsed = RoleRoutingSettingsSchema.safeParse({ rules, confidenceThreshold });
  if (!parsed.success) {
    return { problem: parsed.error.issues[0]?.message ?? "Role routing settings are invalid." };
  }
  return { settings: parsed.data };
}

/**
 * Organisation role routing (#BIT-236, owners only): rules that send new tasks to a role by label or
 * project, and the confidence a model answer needs before its role is used.
 */
export function RoleRoutingSection({ orgSlug }: RoleRoutingSectionProps) {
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

  if (!draft) {
    return (
      <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
        <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">Role routing</h2>
        {error ? (
          <p role="alert" className="m-0 text-xs text-danger">
            {error}
          </p>
        ) : (
          <p className="m-0 text-xs text-ink-3">Loading role routing…</p>
        )}
      </section>
    );
  }

  const currentDraft = draft;

  function patchRule(position: number, next: Partial<RuleDraft>) {
    setDraft((prev) =>
      prev
        ? { ...prev, rules: prev.rules.map((rule, index) => (index === position ? { ...rule, ...next } : rule)) }
        : prev,
    );
    setNotice(null);
  }

  function removeRule(position: number) {
    setDraft((prev) => (prev ? { ...prev, rules: prev.rules.filter((_, index) => index !== position) } : prev));
    setNotice(null);
  }

  function addRule() {
    setDraft((prev) =>
      prev ? { ...prev, rules: [...prev.rules, { label: "", projectId: "", roleSlug: FALLBACK_ROLE_SLUG }] } : prev,
    );
    setNotice(null);
  }

  function handleSave(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    const outcome = settingsFrom(currentDraft);
    if ("problem" in outcome) {
      setError(outcome.problem);
      setNotice(null);
      return;
    }
    setIsBusy(true);
    setError(null);
    setNotice(null);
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

  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 font-display text-base font-bold text-ink">Role routing</h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        New tasks go to the first rule that matches. When none does, a model picks a role; an answer below the threshold
        goes to the project manager.
      </p>
      <form onSubmit={handleSave} className="grid gap-4">
        <label className="grid max-w-xs gap-1 text-xs text-ink-2">
          Confidence threshold
          <input
            type="number"
            min={THRESHOLD_MIN}
            max={THRESHOLD_MAX}
            step={THRESHOLD_STEP}
            value={currentDraft.threshold}
            onChange={(event) => {
              setDraft({ ...currentDraft, threshold: event.target.value });
              setNotice(null);
            }}
            className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
          />
        </label>

        <div className="grid gap-3">
          {currentDraft.rules.map((rule, position) => (
            <div key={position} className="grid gap-2 rounded border border-rule p-3 sm:grid-cols-[1fr_1fr_1fr_auto]">
              <label className="grid gap-1 text-xs text-ink-2">
                Label
                <input
                  type="text"
                  maxLength={ROLE_ROUTING_LABEL_MAX}
                  value={rule.label}
                  onChange={(event) => {
                    patchRule(position, { label: event.target.value });
                  }}
                  className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs text-ink-2">
                Project ID
                <input
                  type="text"
                  maxLength={ROLE_ROUTING_PROJECT_ID_MAX}
                  value={rule.projectId}
                  onChange={(event) => {
                    patchRule(position, { projectId: event.target.value });
                  }}
                  className="rounded border border-rule bg-paper px-2 py-1 text-sm text-ink"
                />
              </label>
              <label className="grid gap-1 text-xs text-ink-2">
                Role
                <select
                  value={rule.roleSlug}
                  onChange={(event) => {
                    patchRule(position, { roleSlug: event.target.value });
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
                  removeRule(position);
                }}
                className="self-end rounded border border-rule p-2 text-ink-2 hover:text-danger"
              >
                <Trash2 size={14} aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>

        <div>
          <button
            type="button"
            onClick={addRule}
            className="inline-flex items-center gap-2 rounded border border-rule px-3 py-1.5 text-xs text-ink-2"
          >
            <Plus size={14} aria-hidden="true" />
            Add rule
          </button>
        </div>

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
            className="inline-flex items-center gap-2 rounded bg-ink px-3 py-1.5 text-xs text-paper disabled:opacity-50"
          >
            <Save size={14} aria-hidden="true" />
            Save routing
          </button>
        </div>
      </form>
    </section>
  );
}
