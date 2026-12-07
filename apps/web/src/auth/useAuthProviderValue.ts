import { useCallback, useEffect, useMemo, useState } from "react";
import type { Organisation, OrganisationRole, User, UserOrganisationMembership } from "@bitig/core";
import {
  checkSession,
  fetchAuthMe,
  loginWithNostr as apiLoginWithNostr,
  loginWithPassword as apiLoginWithPassword,
  logout as apiLogout,
  requestRegistrationCode,
  requestSignInCode,
  verifyAuthCode as apiVerifyAuthCode,
  type LoginResult,
} from "../services/session";
import { trackEvent } from "../services/analytics";
import type { AuthContextValue, AuthStatus } from "./auth-types";

const ACTIVE_ORG_STORAGE_KEY = "bitig:active-org";

interface SessionPayload {
  readonly user: string;
  readonly profile?: User | undefined;
  readonly memberships?: readonly UserOrganisationMembership[] | undefined;
  readonly needsOnboarding?: boolean | undefined;
}

/** Emits `sign_up` for a new account and `login` otherwise; failed or unmarked results emit nothing. */
function trackSignInOutcome(result: LoginResult, method: "email" | "nostr", invited: boolean): void {
  if (!result.ok || result.isNewUser === undefined) return;
  if (result.isNewUser) {
    trackEvent("sign_up", { method, invited });
  } else {
    trackEvent("login", { method });
  }
}

function readStoredOrgRef(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_ORG_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStoredOrgRef(orgRef: string | null): void {
  try {
    if (orgRef) {
      window.localStorage.setItem(ACTIVE_ORG_STORAGE_KEY, orgRef);
    } else {
      window.localStorage.removeItem(ACTIVE_ORG_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function resolveNextOrgRef(
  prev: string | null,
  membershipsList: readonly UserOrganisationMembership[],
  fallbackSlug: string,
): string {
  const stillMember =
    prev !== null && membershipsList.some((m) => m.organisation.id === prev || m.organisation.slug === prev);
  const next = stillMember ? prev : fallbackSlug;
  writeStoredOrgRef(next);
  return next;
}

function resolveActiveMembership(
  memberships: readonly UserOrganisationMembership[],
  selectedOrgRef: string | null,
): UserOrganisationMembership | null {
  if (memberships.length === 0) return null;
  if (selectedOrgRef) {
    const found = memberships.find(
      (m) => m.organisation.id === selectedOrgRef || m.organisation.slug === selectedOrgRef,
    );
    if (found) return found;
  }
  return memberships[0] ?? null;
}

async function hydrateLoginResult(
  result: LoginResult,
  applySessionData: (data: SessionPayload) => void,
): Promise<LoginResult> {
  if (!result.ok) return result;
  if (result.profile && result.memberships) {
    applySessionData(result);
    return result;
  }
  const me = await fetchAuthMe();
  applySessionData({
    user: result.user,
    ...(me ? { profile: me.profile, memberships: me.memberships, needsOnboarding: me.needsOnboarding } : {}),
  });
  return result;
}

function useSessionBootstrap(
  enabled: boolean,
  applySessionData: (data: SessionPayload) => void,
  setStatus: (status: AuthStatus) => void,
): void {
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    checkSession(controller.signal).then(
      (result) => {
        if (result.kind === "signed_in") {
          applySessionData(result);
        } else {
          setStatus(result.kind === "signed_out" ? "unauthenticated" : "unknown");
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        console.error("unexpected session check failure", error);
        setStatus("unknown");
      },
    );
    return () => {
      controller.abort();
    };
  }, [enabled, applySessionData, setStatus]);
}

function useAuthState(enabled: boolean) {
  const [status, setStatus] = useState<AuthStatus>(enabled ? "checking" : "disabled");
  const [user, setUser] = useState<string | null>(null);
  const [profile, setProfile] = useState<User | null>(null);
  const [memberships, setMemberships] = useState<readonly UserOrganisationMembership[]>([]);
  const [needsOnboarding, setNeedsOnboarding] = useState(false);
  const [selectedOrgRef, setSelectedOrgRef] = useState<string | null>(() => readStoredOrgRef());

  const applySessionData = useCallback((data: SessionPayload) => {
    setUser(data.user);
    if (data.profile !== undefined) setProfile(data.profile);
    if (data.memberships !== undefined) {
      const list = data.memberships;
      setMemberships(list);
      const firstOrg = list[0]?.organisation;
      if (firstOrg) setSelectedOrgRef((prev) => resolveNextOrgRef(prev, list, firstOrg.slug));
    }
    if (data.needsOnboarding !== undefined) setNeedsOnboarding(data.needsOnboarding);
    else if (data.memberships !== undefined) setNeedsOnboarding(data.memberships.length === 0);
    setStatus("authenticated");
  }, []);

  const selectOrg = useCallback((orgIdOrSlug: string) => {
    setSelectedOrgRef(orgIdOrSlug);
    writeStoredOrgRef(orgIdOrSlug);
  }, []);

  const expire = useCallback(() => {
    setUser(null);
    setProfile(null);
    setMemberships([]);
    setNeedsOnboarding(false);
    setStatus((current) => (current === "disabled" ? current : "unauthenticated"));
  }, []);

  return {
    status,
    setStatus,
    user,
    profile,
    memberships,
    needsOnboarding,
    selectedOrgRef,
    applySessionData,
    selectOrg,
    expire,
  };
}

type VerifyAuthInput = Parameters<typeof apiVerifyAuthCode>[0];

function useAuthMethods(applySessionData: (data: SessionPayload) => void, expire: () => void) {
  const refreshAuth = useCallback(async () => {
    const me = await fetchAuthMe();
    if (me) {
      applySessionData({
        user: me.profile.username,
        profile: me.profile,
        memberships: me.memberships,
        needsOnboarding: me.needsOnboarding,
      });
    }
  }, [applySessionData]);

  const verifyAuthCode = useCallback(
    async (input: VerifyAuthInput) => {
      const invited = Boolean(input.inviteToken);
      const result = await apiVerifyAuthCode(input);
      trackSignInOutcome(result, "email", invited);
      return hydrateLoginResult(result, applySessionData);
    },
    [applySessionData],
  );

  const loginWithPassword = useCallback(
    async (username: string, password: string) =>
      hydrateLoginResult(await apiLoginWithPassword(username, password), applySessionData),
    [applySessionData],
  );

  const loginWithNostr = useCallback(async () => {
    const result = await apiLoginWithNostr();
    trackSignInOutcome(result, "nostr", false);
    return hydrateLoginResult(result, applySessionData);
  }, [applySessionData]);

  const logout = useCallback(async () => {
    await apiLogout();
    expire();
  }, [expire]);

  return useMemo(
    () => ({
      refreshAuth,
      requestSignInCode,
      requestRegistrationCode,
      verifyAuthCode,
      loginWithPassword,
      loginWithNostr,
      logout,
    }),
    [refreshAuth, verifyAuthCode, loginWithPassword, loginWithNostr, logout],
  );
}

export function useAuthProviderValue(enabled: boolean): AuthContextValue {
  const state = useAuthState(enabled);
  useSessionBootstrap(enabled, state.applySessionData, state.setStatus);
  const methods = useAuthMethods(state.applySessionData, state.expire);

  const activeMembership = useMemo(
    () => resolveActiveMembership(state.memberships, state.selectedOrgRef),
    [state.memberships, state.selectedOrgRef],
  );
  const currentOrg: Organisation | null = activeMembership?.organisation ?? null;
  const currentRole: OrganisationRole = activeMembership?.role ?? "owner";
  const isAdmin = state.profile?.platformRole === "admin";

  return useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      user: state.user,
      profile: state.profile,
      memberships: state.memberships,
      needsOnboarding: state.needsOnboarding,
      currentOrg,
      currentRole,
      isAdmin,
      selectOrg: state.selectOrg,
      expire: state.expire,
      ...methods,
    }),
    [
      state.status,
      state.user,
      state.profile,
      state.memberships,
      state.needsOnboarding,
      currentOrg,
      currentRole,
      isAdmin,
      state.selectOrg,
      state.expire,
      methods,
    ],
  );
}
