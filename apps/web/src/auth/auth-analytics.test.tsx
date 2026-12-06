import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { trackEvent } from "../services/analytics";
import { getPublicInvitationInfo } from "../services/multi-user";
import * as sessionApi from "../services/session";
import { AuthProvider } from "./auth-context";
import type { AuthContextValue } from "./auth-types";
import { LoginPage } from "./LoginPage";
import { RegisterPage } from "./RegisterPage";
import { useAuth } from "./useAuth";

vi.mock("../services/analytics", () => ({ trackEvent: vi.fn() }));
vi.mock("../services/multi-user", () => ({ getPublicInvitationInfo: vi.fn() }));
vi.mock("../services/session", () => ({
  checkSession: vi.fn(),
  fetchAuthMe: vi.fn(),
  loginWithNostr: vi.fn(),
  loginWithPassword: vi.fn(),
  logout: vi.fn(),
  requestRegistrationCode: vi.fn(),
  requestSignInCode: vi.fn(),
  verifyAuthCode: vi.fn(),
}));

const INVITE_TOKEN = "invite-token";
const EMAIL = "alice@example.com";
const CODE = "123456";

function AuthCapture({ onValue }: { readonly onValue: (value: AuthContextValue) => void }): null {
  const value = useAuth();
  useEffect(() => {
    onValue(value);
  });
  return null;
}

/** Renders inside an AuthProvider and returns a getter for the latest auth context value. */
function renderWithAuth(children?: ReactNode): () => AuthContextValue {
  let latest: AuthContextValue | undefined;
  render(
    <AuthProvider enabled={false}>
      <AuthCapture
        onValue={(value) => {
          latest = value;
        }}
      />
      {children}
    </AuthProvider>,
  );
  return () => {
    if (!latest) throw new Error("AuthProvider did not provide a value");
    return latest;
  };
}

describe("sign-in outcome analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sessionApi.fetchAuthMe).mockResolvedValue(null);
  });

  it("tracks sign_up for a new account verified by email", async () => {
    vi.mocked(sessionApi.verifyAuthCode).mockResolvedValue({ ok: true, user: "alice", isNewUser: true });
    const getAuth = renderWithAuth();
    await act(async () => {
      await getAuth().verifyAuthCode({ email: EMAIL, code: CODE });
    });
    expect(trackEvent).toHaveBeenCalledWith("sign_up", { method: "email", invited: false });
  });

  it("marks an invited sign_up as invited", async () => {
    vi.mocked(sessionApi.verifyAuthCode).mockResolvedValue({ ok: true, user: "alice", isNewUser: true });
    const getAuth = renderWithAuth();
    await act(async () => {
      await getAuth().verifyAuthCode({ email: EMAIL, code: CODE, inviteToken: INVITE_TOKEN });
    });
    expect(trackEvent).toHaveBeenCalledWith("sign_up", { method: "email", invited: true });
  });

  it("tracks login, not sign_up, for an existing Nostr account", async () => {
    vi.mocked(sessionApi.loginWithNostr).mockResolvedValue({ ok: true, user: "npub-user", isNewUser: false });
    const getAuth = renderWithAuth();
    await act(async () => {
      await getAuth().loginWithNostr();
    });
    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith("login", { method: "nostr" });
  });

  it("tracks nothing when the sign-in is rejected", async () => {
    vi.mocked(sessionApi.verifyAuthCode).mockResolvedValue({ ok: false, error: "Invalid code." });
    const getAuth = renderWithAuth();
    await act(async () => {
      await getAuth().verifyAuthCode({ email: EMAIL, code: CODE });
    });
    expect(trackEvent).not.toHaveBeenCalled();
  });
});

describe("registration and invitation analytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(sessionApi.fetchAuthMe).mockResolvedValue(null);
    vi.mocked(sessionApi.requestRegistrationCode).mockResolvedValue({ ok: true });
    vi.mocked(sessionApi.verifyAuthCode).mockResolvedValue({ ok: true, user: "alice", isNewUser: true });
    vi.mocked(getPublicInvitationInfo).mockRejectedValue(new Error("no invitation preview in this test"));
  });

  async function completeRegistration(organisationName: string | undefined, invite?: string): Promise<void> {
    const user = userEvent.setup();
    renderWithAuth(<RegisterPage {...(invite ? { invite } : {})} />);
    await user.type(screen.getByLabelText("Email"), EMAIL);
    await user.type(screen.getByLabelText("Username"), "alice");
    await user.type(screen.getByLabelText("Display name"), "Alice");
    if (organisationName) {
      await user.type(screen.getByLabelText(/Organisation name/), organisationName);
    }
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    await user.type(await screen.findByLabelText("Verification code"), CODE);
    await user.click(screen.getByRole("button", { name: "Complete registration" }));
  }

  it("tracks sign_up_started when the registration code is requested", async () => {
    const user = userEvent.setup();
    renderWithAuth(<RegisterPage />);
    await user.type(screen.getByLabelText("Email"), EMAIL);
    await user.type(screen.getByLabelText("Username"), "alice");
    await user.type(screen.getByLabelText("Display name"), "Alice");
    await user.click(screen.getByRole("button", { name: "Send verification code" }));
    expect(trackEvent).toHaveBeenCalledWith("sign_up_started", { method: "email", invited: false });
  });

  it("tracks org_created when a registration names an organisation", async () => {
    await completeRegistration("Acme Labs");
    expect(trackEvent).toHaveBeenCalledWith("org_created", { source: "register" });
    expect(trackEvent).not.toHaveBeenCalledWith("org_invite_accepted", expect.anything());
  });

  it("tracks org_invite_accepted, not org_created, for an invited registration", async () => {
    await completeRegistration(undefined, INVITE_TOKEN);
    expect(trackEvent).toHaveBeenCalledWith("sign_up_started", { method: "email", invited: true });
    expect(trackEvent).toHaveBeenCalledWith("org_invite_accepted", { source: "register" });
    expect(trackEvent).not.toHaveBeenCalledWith("org_created", expect.anything());
  });

  it("tracks org_invite_accepted with the login source when an invite is verified on sign-in", async () => {
    const user = userEvent.setup();
    vi.mocked(sessionApi.requestSignInCode).mockResolvedValue({ ok: true });
    renderWithAuth(<LoginPage invite={INVITE_TOKEN} />);
    await user.type(screen.getByLabelText(/email/i), EMAIL);
    await user.click(screen.getByRole("button", { name: "Send sign-in code" }));
    await user.type(await screen.findByLabelText(/code/i), CODE);
    await user.click(screen.getByRole("button", { name: "Verify & sign in" }));
    expect(trackEvent).toHaveBeenCalledWith("org_invite_accepted", { source: "login" });
  });
});
