import { AlertTriangle } from "lucide-react";
import { useState, type SyntheticEvent } from "react";
import { hrefFor, navigate } from "../../routing/router";
import { confirmAccountDelete, requestAccountDeleteCode } from "../../services/multi-user";

interface DeleteConfirmFormProps {
  readonly deleteCode: string;
  readonly deleteBusy: boolean;
  readonly onChange: (code: string) => void;
  readonly onCancel: () => void;
  readonly onSubmit: (e: SyntheticEvent<HTMLFormElement>) => void;
}

function DeleteConfirmForm({ deleteCode, deleteBusy, onChange, onCancel, onSubmit }: DeleteConfirmFormProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor="delete-account-code" className="block text-xs font-semibold text-ink-2">
          Enter the 6-digit confirmation code sent to your email
        </label>
        <input
          id="delete-account-code"
          type="text"
          inputMode="numeric"
          maxLength={6}
          required
          placeholder="123456"
          value={deleteCode}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm text-ink"
          disabled={deleteBusy}
        />
      </div>
      <button
        type="submit"
        disabled={deleteBusy || !deleteCode.trim()}
        className="rounded-md bg-danger px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
      >
        {deleteBusy ? "Deleting\u2026" : "Confirm account deletion"}
      </button>
      <button type="button" onClick={onCancel} className="rounded-md border border-rule px-3 py-2 text-xs text-ink-2">
        Cancel
      </button>
    </form>
  );
}

function useAccountDeletion(expire: () => void) {
  const [step, setStep] = useState<"idle" | "code">("idle");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function requestCode() {
    setBusy(true);
    setError(null);
    try {
      await requestAccountDeleteCode();
      setStep("code");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send deletion code");
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await confirmAccountDelete(code.trim());
      expire();
      navigate(hrefFor({ name: "login" }), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete account");
      setBusy(false);
    }
  }

  return { step, setStep, code, setCode, busy, error, requestCode, confirmDelete };
}

export function ProfileDeleteSection({ expire }: { readonly expire: () => void }) {
  const state = useAccountDeletion(expire);
  return (
    <section className="rounded-lg border border-danger/30 bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 flex items-center gap-2 font-display text-base font-bold text-danger">
        <AlertTriangle size={16} aria-hidden="true" />
        Delete account
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Deleting your account soft-deletes your user profile, revokes all active sessions and API tokens, and removes
        your memberships. You must transfer ownership or delete any organisation where you are the sole owner first.
      </p>
      {state.error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {state.error}
        </div>
      )}
      {state.step === "idle" ? (
        <button
          type="button"
          disabled={state.busy}
          onClick={() => void state.requestCode()}
          className="rounded-md border border-danger/40 bg-danger-soft px-4 py-2 text-xs font-semibold text-danger hover:opacity-90 disabled:opacity-50"
        >
          {state.busy ? "Sending confirmation code\u2026" : "Delete my account\u2026"}
        </button>
      ) : (
        <DeleteConfirmForm
          deleteCode={state.code}
          deleteBusy={state.busy}
          onChange={state.setCode}
          onCancel={() => {
            state.setStep("idle");
            state.setCode("");
          }}
          onSubmit={(e) => void state.confirmDelete(e)}
        />
      )}
    </section>
  );
}
