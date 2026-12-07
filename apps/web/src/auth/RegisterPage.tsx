import { useState, type Dispatch, type SetStateAction, type SyntheticEvent } from "react";
import { Mail, UserPlus } from "lucide-react";
import { hrefFor, navigate } from "../routing/router";
import { trackEvent } from "../services/analytics";
import type { PublicInvitationPreview } from "../services/multi-user";
import type { AuthContextValue } from "./auth-types";
import { RegisterCodeForm, RegisterDetailsForm } from "./RegisterForms";
import { useAuth } from "./useAuth";
import { useInvitePreview } from "./useInvitePreview";

interface RegisterPageProps {
  readonly next?: string | undefined;
  readonly invite?: string | undefined;
}

interface RegisterHeaderProps {
  readonly step: "details" | "code";
  readonly email: string;
  readonly inviteInfo: PublicInvitationPreview | null;
  readonly error: string | null;
}

function RegisterHeader({ step, email, inviteInfo, error }: RegisterHeaderProps) {
  return (
    <>
      <div className="mb-5 flex items-center gap-3">
        <img src="/logo.svg" alt="bitig" width={81} height={32} />
      </div>
      <div className="mb-5 flex items-center gap-3">
        <div className="flex size-9 items-center justify-center rounded-md bg-accent-soft text-accent-ink">
          {step === "code" ? <Mail size={18} aria-hidden="true" /> : <UserPlus size={18} aria-hidden="true" />}
        </div>
        <div>
          <h1 className="m-0 font-display text-lg font-bold text-ink">Create Account</h1>
          <p className="m-0 text-xs text-ink-3">
            {step === "code"
              ? `Enter the 6-digit verification code sent to ${email}.`
              : "Register with your email — no password required."}
          </p>
        </div>
      </div>
      {inviteInfo && (
        <div className="mb-4 rounded-md border border-accent/30 bg-accent-soft px-3 py-2 text-xs text-accent-ink">
          Joining <strong>{inviteInfo.orgName}</strong> as <span className="font-mono">{inviteInfo.role}</span>.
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

interface RegisterActionContext {
  readonly auth: Pick<AuthContextValue, "requestRegistrationCode" | "verifyAuthCode">;
  readonly email: string;
  readonly username: string;
  readonly displayName: string;
  readonly organisationName: string;
  readonly code: string;
  readonly next: string | undefined;
  readonly invite: string | undefined;
  readonly setStep: Dispatch<SetStateAction<"details" | "code">>;
  readonly setError: Dispatch<SetStateAction<string | null>>;
  readonly setSubmitting: Dispatch<SetStateAction<boolean>>;
}

async function submitRegistrationDetails(ctx: RegisterActionContext, event: SyntheticEvent<HTMLFormElement>) {
  event.preventDefault();
  if (!ctx.email.trim() || !ctx.username.trim() || !ctx.displayName.trim()) {
    ctx.setError("Email, username, and display name are required");
    return;
  }
  ctx.setSubmitting(true);
  ctx.setError(null);
  trackEvent("sign_up_started", { method: "email", invited: Boolean(ctx.invite) });
  const result = await ctx.auth.requestRegistrationCode({
    email: ctx.email.trim(),
    username: ctx.username.trim(),
    displayName: ctx.displayName.trim(),
    ...(ctx.invite ? { inviteToken: ctx.invite } : {}),
    ...(ctx.organisationName.trim() ? { organisationName: ctx.organisationName.trim() } : {}),
  });
  ctx.setSubmitting(false);
  if (!result.ok) {
    ctx.setError(result.error);
    return;
  }
  ctx.setStep("code");
}

async function submitRegistrationCode(ctx: RegisterActionContext, event: SyntheticEvent<HTMLFormElement>) {
  event.preventDefault();
  if (!ctx.code.trim()) {
    ctx.setError("Verification code is required");
    return;
  }
  ctx.setSubmitting(true);
  ctx.setError(null);
  const result = await ctx.auth.verifyAuthCode({
    email: ctx.email.trim(),
    code: ctx.code.trim(),
    ...(ctx.invite ? { inviteToken: ctx.invite } : {}),
    ...(ctx.organisationName.trim() ? { organisationName: ctx.organisationName.trim() } : {}),
  });
  ctx.setSubmitting(false);
  if (!result.ok) {
    ctx.setError(result.error);
    return;
  }
  // The Worker accepts an invite before it considers an organisation name, so only one of these applies.
  if (ctx.invite) trackEvent("org_invite_accepted", { source: "register" });
  else if (ctx.organisationName.trim()) trackEvent("org_created", { source: "register" });
  navigate(ctx.next ?? hrefFor({ name: "overview" }), { replace: true });
}

function useRegisterController(next: string | undefined, invite: string | undefined) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [organisationName, setOrganisationName] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"details" | "code">("details");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inviteInfo = useInvitePreview(invite, setEmail);
  const ctx = {
    auth,
    email,
    username,
    displayName,
    organisationName,
    code,
    next,
    invite,
    setStep,
    setError,
    setSubmitting,
  };
  const resetToDetails = () => {
    setStep("details");
    setCode("");
    setError(null);
  };
  return {
    email,
    setEmail,
    username,
    setUsername,
    displayName,
    setDisplayName,
    organisationName,
    setOrganisationName,
    code,
    setCode,
    step,
    error,
    submitting,
    inviteInfo,
    requestCode: (event: SyntheticEvent<HTMLFormElement>) => void submitRegistrationDetails(ctx, event),
    verifyCode: (event: SyntheticEvent<HTMLFormElement>) => void submitRegistrationCode(ctx, event),
    resetToDetails,
  };
}

export function RegisterPage({ next, invite }: RegisterPageProps) {
  const ctrl = useRegisterController(next, invite);
  return (
    <main className="grid min-h-dvh place-items-center bg-paper-2 p-4">
      <div className="w-full max-w-sm rounded-lg border border-rule bg-paper p-6 shadow-lg">
        <RegisterHeader step={ctrl.step} email={ctrl.email} inviteInfo={ctrl.inviteInfo} error={ctrl.error} />
        {ctrl.step === "details" ? (
          <RegisterDetailsForm
            email={ctrl.email}
            setEmail={ctrl.setEmail}
            username={ctrl.username}
            setUsername={ctrl.setUsername}
            displayName={ctrl.displayName}
            setDisplayName={ctrl.setDisplayName}
            organisationName={ctrl.organisationName}
            setOrganisationName={ctrl.setOrganisationName}
            submitting={ctrl.submitting}
            next={next}
            invite={invite}
            onSubmit={ctrl.requestCode}
          />
        ) : (
          <RegisterCodeForm
            code={ctrl.code}
            setCode={ctrl.setCode}
            submitting={ctrl.submitting}
            onSubmit={ctrl.verifyCode}
            onBack={ctrl.resetToDetails}
          />
        )}
      </div>
    </main>
  );
}
