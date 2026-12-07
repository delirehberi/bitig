import { Mail } from "lucide-react";
import { useState, type SyntheticEvent } from "react";
import { requestEmailChange, verifyEmailChange } from "../../services/multi-user";

interface EmailInputFormProps {
  readonly newEmail: string;
  readonly busy: boolean;
  readonly onChange: (value: string) => void;
  readonly onSubmit: (e: SyntheticEvent<HTMLFormElement>) => void;
}

function EmailInputForm({ newEmail, busy, onChange, onSubmit }: EmailInputFormProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor="profile-new-email" className="block text-xs font-semibold text-ink-2">
          New email address
        </label>
        <input
          id="profile-new-email"
          type="email"
          required
          placeholder="new@example.com"
          value={newEmail}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink"
          disabled={busy}
        />
      </div>
      <button
        type="submit"
        disabled={busy || !newEmail.trim()}
        className="rounded-md border border-rule bg-paper-2 px-4 py-2 text-xs font-semibold text-ink hover:bg-paper-3 disabled:opacity-50"
      >
        {busy ? "Sending\u2026" : "Send verification code"}
      </button>
    </form>
  );
}

interface EmailVerifyFormProps {
  readonly newEmail: string;
  readonly emailCode: string;
  readonly busy: boolean;
  readonly onChange: (value: string) => void;
  readonly onCancel: () => void;
  readonly onSubmit: (e: SyntheticEvent<HTMLFormElement>) => void;
}

function EmailVerifyForm({ newEmail, emailCode, busy, onChange, onCancel, onSubmit }: EmailVerifyFormProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor="profile-email-code" className="block text-xs font-semibold text-ink-2">
          6-digit code sent to {newEmail}
        </label>
        <input
          id="profile-email-code"
          type="text"
          inputMode="numeric"
          maxLength={6}
          required
          placeholder="123456"
          value={emailCode}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm text-ink"
          disabled={busy}
        />
      </div>
      <button
        type="submit"
        disabled={busy || !emailCode.trim()}
        className="rounded-md bg-accent px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50"
      >
        {busy ? "Confirming\u2026" : "Confirm email"}
      </button>
      <button type="button" onClick={onCancel} className="rounded-md border border-rule px-3 py-2 text-xs text-ink-2">
        Cancel
      </button>
    </form>
  );
}

function useEmailChangeFlow(refreshAuth: () => Promise<void>) {
  const [newEmail, setNewEmail] = useState("");
  const [step, setStep] = useState<"input" | "verify">("input");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function requestCode(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newEmail.trim()) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await requestEmailChange(newEmail.trim());
      setStep("verify");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send verification code");
    } finally {
      setBusy(false);
    }
  }

  async function confirmChange(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await verifyEmailChange(newEmail.trim(), code.trim());
      await refreshAuth();
      setStep("input");
      setNewEmail("");
      setCode("");
      setMessage("Email address updated.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not verify email change");
    } finally {
      setBusy(false);
    }
  }

  return { newEmail, setNewEmail, step, setStep, code, setCode, busy, error, message, requestCode, confirmChange };
}

function EmailFeedbackBanner({ error, message }: { readonly error: string | null; readonly message: string | null }) {
  return (
    <>
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger"
        >
          {error}
        </div>
      )}
      {message && (
        <div role="status" className="mb-4 rounded-md border border-ok/30 bg-paper-2 px-3 py-2 text-xs text-ink">
          {message}
        </div>
      )}
    </>
  );
}

export function ProfileEmailSection({
  currentEmail,
  refreshAuth,
}: {
  readonly currentEmail: string | undefined;
  readonly refreshAuth: () => Promise<void>;
}) {
  const state = useEmailChangeFlow(refreshAuth);
  return (
    <section className="mb-6 rounded-lg border border-rule bg-paper p-6 shadow-xs">
      <h2 className="m-0 mb-2 flex items-center gap-2 font-display text-base font-bold text-ink">
        <Mail size={16} aria-hidden="true" className="text-accent-ink" />
        Email address
      </h2>
      <p className="m-0 mb-4 text-xs text-ink-3">
        Current email: <strong className="font-semibold text-ink-2">{currentEmail ?? "\u2014"}</strong>. Changing your
        email sends a 6-digit verification code to the new address.
      </p>
      <EmailFeedbackBanner error={state.error} message={state.message} />
      {state.step === "input" ? (
        <EmailInputForm
          newEmail={state.newEmail}
          busy={state.busy}
          onChange={state.setNewEmail}
          onSubmit={(e) => void state.requestCode(e)}
        />
      ) : (
        <EmailVerifyForm
          newEmail={state.newEmail}
          emailCode={state.code}
          busy={state.busy}
          onChange={state.setCode}
          onCancel={() => {
            state.setStep("input");
            state.setCode("");
          }}
          onSubmit={(e) => void state.confirmChange(e)}
        />
      )}
    </section>
  );
}
