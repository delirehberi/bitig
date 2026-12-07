import { useState, type Dispatch, type SetStateAction, type SyntheticEvent } from "react";
import { hrefFor, navigate } from "../routing/router";
import { trackEvent } from "../services/analytics";
import type { LoginResult } from "../services/session";
import type { AuthContextValue } from "./auth-types";
import { LoginCodeStep, LoginEmailStep, LoginHeader, type LoginSubmittingMethod } from "./LoginForms";
import { useAuth } from "./useAuth";
import { useInvitePreview } from "./useInvitePreview";

interface LoginPageProps {
  /** Where to go after signing in; already checked to be a same-origin path. */
  readonly next?: string | undefined;
  /** Optional organisation invitation token passed via `?invite=`. */
  readonly invite?: string | undefined;
}

function finishLoginResult(
  result: LoginResult,
  next: string | undefined,
  setSubmittingMethod: Dispatch<SetStateAction<LoginSubmittingMethod>>,
  setError: Dispatch<SetStateAction<string | null>>,
): void {
  if (result.ok) {
    navigate(next ?? hrefFor({ name: "overview" }), { replace: true });
    return;
  }
  setSubmittingMethod(null);
  setError(result.error);
}

interface LoginActionContext {
  readonly auth: Pick<AuthContextValue, "requestSignInCode" | "verifyAuthCode" | "loginWithNostr">;
  readonly email: string;
  readonly code: string;
  readonly next: string | undefined;
  readonly invite: string | undefined;
  readonly setStep: Dispatch<SetStateAction<"email" | "code">>;
  readonly setError: Dispatch<SetStateAction<string | null>>;
  readonly setSubmittingMethod: Dispatch<SetStateAction<LoginSubmittingMethod>>;
}

function createLoginHandlers(ctx: LoginActionContext) {
  return {
    async requestCode(event: SyntheticEvent<HTMLFormElement>) {
      event.preventDefault();
      if (!ctx.email.trim()) {
        ctx.setError("Email is required");
        return;
      }
      ctx.setSubmittingMethod("email");
      ctx.setError(null);
      const result = await ctx.auth.requestSignInCode(ctx.email.trim());
      ctx.setSubmittingMethod(null);
      if (!result.ok) {
        ctx.setError(result.error);
        return;
      }
      ctx.setStep("code");
    },
    async verifyCode(event: SyntheticEvent<HTMLFormElement>) {
      event.preventDefault();
      if (!ctx.code.trim()) {
        ctx.setError("Verification code is required");
        return;
      }
      ctx.setSubmittingMethod("verify");
      ctx.setError(null);
      const result = await ctx.auth.verifyAuthCode({
        email: ctx.email.trim(),
        code: ctx.code.trim(),
        ...(ctx.invite ? { inviteToken: ctx.invite } : {}),
      });
      if (result.ok && ctx.invite) trackEvent("org_invite_accepted", { source: "login" });
      finishLoginResult(result, ctx.next, ctx.setSubmittingMethod, ctx.setError);
    },
    async nostrLogin() {
      ctx.setSubmittingMethod("nostr");
      ctx.setError(null);
      finishLoginResult(await ctx.auth.loginWithNostr(), ctx.next, ctx.setSubmittingMethod, ctx.setError);
    },
  };
}

function useLoginController(next: string | undefined, invite: string | undefined) {
  const auth = useAuth();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [submittingMethod, setSubmittingMethod] = useState<LoginSubmittingMethod>(null);
  const inviteInfo = useInvitePreview(invite, setEmail);
  const handlers = createLoginHandlers({ auth, email, code, next, invite, setStep, setError, setSubmittingMethod });
  const reset = () => {
    setStep("email");
    setCode("");
    setError(null);
  };
  return { email, setEmail, code, setCode, step, error, submittingMethod, inviteInfo, handlers, reset };
}

export function LoginPage({ next, invite }: LoginPageProps) {
  const ctrl = useLoginController(next, invite);
  return (
    <main className="grid min-h-dvh place-items-center bg-paper-2 p-4">
      <div className="w-full max-w-sm rounded-lg border border-rule bg-paper p-6 shadow-lg">
        <LoginHeader step={ctrl.step} email={ctrl.email} inviteInfo={ctrl.inviteInfo} error={ctrl.error} />
        {ctrl.step === "email" ? (
          <LoginEmailStep
            email={ctrl.email}
            setEmail={ctrl.setEmail}
            submittingMethod={ctrl.submittingMethod}
            next={next}
            invite={invite}
            onSubmit={(event) => void ctrl.handlers.requestCode(event)}
            onNostrLogin={() => void ctrl.handlers.nostrLogin()}
          />
        ) : (
          <LoginCodeStep
            code={ctrl.code}
            setCode={ctrl.setCode}
            submittingMethod={ctrl.submittingMethod}
            onSubmit={(event) => void ctrl.handlers.verifyCode(event)}
            onReset={ctrl.reset}
          />
        )}
      </div>
    </main>
  );
}
