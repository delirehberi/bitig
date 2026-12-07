import type { Dispatch, SetStateAction, SyntheticEvent } from "react";
import { Lock, Mail } from "lucide-react";
import { Link } from "../routing/Link";
import { hrefFor } from "../routing/router";
import type { PublicInvitationPreview } from "../services/multi-user";

export type LoginSubmittingMethod = "email" | "verify" | "nostr" | null;

interface LoginHeaderProps {
  readonly step: "email" | "code";
  readonly email: string;
  readonly inviteInfo: PublicInvitationPreview | null;
  readonly error: string | null;
}

export function LoginHeader({ step, email, inviteInfo, error }: LoginHeaderProps) {
  return (
    <>
      <div className="mb-5 flex items-center gap-3">
        <img src="/logo.svg" alt="bitig" width={81} height={32} />
      </div>
      <div className="mb-5 flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          {step === "code" ? <Mail size={18} aria-hidden="true" /> : <Lock size={18} aria-hidden="true" />}
        </div>
        <div>
          <h1 className="m-0 font-display text-lg font-bold text-ink">Sign In</h1>
          <p className="m-0 text-xs text-ink-3">
            {step === "code"
              ? `Enter the 6-digit code sent to ${email}.`
              : "Sign in with a one-time email code or a NIP-07 Nostr extension."}
          </p>
        </div>
      </div>
      {inviteInfo && (
        <div className="mb-4 rounded-md border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent-ink">
          You have been invited to join <strong>{inviteInfo.orgName}</strong> as{" "}
          <span className="font-mono">{inviteInfo.role}</span>.
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="mb-4 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-xs font-medium text-danger"
        >
          {error}
        </div>
      )}
    </>
  );
}

interface LoginAlternateActionsProps {
  readonly submittingMethod: LoginSubmittingMethod;
  readonly next: string | undefined;
  readonly invite: string | undefined;
  readonly onNostrLogin: () => void;
}

function LoginAlternateActions({ submittingMethod, next, invite, onNostrLogin }: LoginAlternateActionsProps) {
  const registerHref = hrefFor({
    name: "register",
    ...(next ? { next } : {}),
    ...(invite ? { invite } : {}),
  });
  return (
    <>
      <div className="flex items-center gap-3 text-2xs uppercase tracking-wider text-ink-3" aria-hidden="true">
        <span className="h-px flex-1 bg-rule" />
        or
        <span className="h-px flex-1 bg-rule" />
      </div>
      <button
        type="button"
        onClick={onNostrLogin}
        disabled={submittingMethod !== null}
        className="rounded-md border border-rule bg-paper-2 px-4 py-2 text-sm font-semibold text-ink transition-colors hover:bg-paper-3 disabled:opacity-50"
      >
        {submittingMethod === "nostr" ? "Waiting for signature\u2026" : "Sign in with Nostr"}
      </button>
      <p className="m-0 text-center text-xs text-ink-3">
        New to Bitig?{" "}
        <Link href={registerHref} className="font-semibold text-accent-ink hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}

interface LoginEmailStepProps {
  readonly email: string;
  readonly setEmail: Dispatch<SetStateAction<string>>;
  readonly submittingMethod: LoginSubmittingMethod;
  readonly next: string | undefined;
  readonly invite: string | undefined;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
  readonly onNostrLogin: () => void;
}

export function LoginEmailStep({
  email,
  setEmail,
  submittingMethod,
  next,
  invite,
  onSubmit,
  onNostrLogin,
}: LoginEmailStepProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div>
        <label htmlFor="auth-email" className="block text-xs font-semibold text-ink-2">
          Email
        </label>
        <input
          id="auth-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          autoFocus
          placeholder="you@example.com"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={submittingMethod !== null}
        />
      </div>
      <button
        type="submit"
        disabled={submittingMethod !== null}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submittingMethod === "email" ? "Sending code\u2026" : "Send sign-in code"}
      </button>
      <LoginAlternateActions
        submittingMethod={submittingMethod}
        next={next}
        invite={invite}
        onNostrLogin={onNostrLogin}
      />
    </form>
  );
}

interface LoginCodeStepProps {
  readonly code: string;
  readonly setCode: Dispatch<SetStateAction<string>>;
  readonly submittingMethod: LoginSubmittingMethod;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
  readonly onReset: () => void;
}

export function LoginCodeStep({ code, setCode, submittingMethod, onSubmit, onReset }: LoginCodeStepProps) {
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <div>
        <label htmlFor="auth-code" className="block text-xs font-semibold text-ink-2">
          Verification code
        </label>
        <input
          id="auth-code"
          name="code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          required
          autoFocus
          placeholder="123456"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
          className="mt-1 w-full rounded-md border border-rule bg-paper-2 px-3 py-2 font-mono text-sm tracking-widest text-ink placeholder:text-ink-3 focus-visible:outline-focus"
          disabled={submittingMethod !== null}
        />
      </div>
      <button
        type="submit"
        disabled={submittingMethod !== null}
        className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-opacity hover:opacity-90 disabled:opacity-50"
      >
        {submittingMethod === "verify" ? "Verifying\u2026" : "Verify & sign in"}
      </button>
      <button
        type="button"
        onClick={onReset}
        disabled={submittingMethod !== null}
        className="rounded-md border border-rule bg-paper-2 px-4 py-2 text-xs font-semibold text-ink-2 transition-colors hover:bg-paper-3"
      >
        Use a different email
      </button>
    </form>
  );
}
