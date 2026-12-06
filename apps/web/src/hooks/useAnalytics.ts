import { useEffect, useRef } from "react";
import { useAuth } from "../auth/useAuth";
import { useLocationHref, useRoute } from "../routing/router";
import {
  deploymentTypeFor,
  setAnalyticsUser,
  setAnalyticsUserProperties,
  toAnalyticsFlag,
  trackPageView,
  type AnalyticsAccountState,
} from "../services/analytics";
import { fetchT3Hosts } from "../services/t3";

/**
 * Sends a sanitized page_view on each SPA navigation. The first href is skipped because
 * gtm.js already reports the initial load.
 */
export function usePageViewTracking(): void {
  const href = useLocationHref();
  const route = useRoute();
  const lastTrackedHref = useRef(href);

  useEffect(() => {
    if (href === lastTrackedHref.current) return;
    lastTrackedHref.current = href;
    trackPageView(route, href);
  }, [href, route]);
}

function accountStateFor(isAuthenticated: boolean, needsOnboarding: boolean): AnalyticsAccountState {
  if (!isAuthenticated) return "visitor";
  return needsOnboarding ? "onboarding" : "active";
}

/**
 * Keeps `user_id` and the auth/org traits in step with the session. Logout clears `user_id`
 * with null. Host connectivity is read from the Worker only while signed in.
 */
export function useAnalyticsUserSync(): void {
  const { status, profile, needsOnboarding, currentOrg } = useAuth();
  const isAuthenticated = status === "authenticated";
  const userId = isAuthenticated && profile ? profile.id : null;
  const accountState = accountStateFor(isAuthenticated, needsOnboarding);
  const hasOrg = currentOrg !== null;

  useEffect(() => {
    setAnalyticsUser(userId);
  }, [userId]);

  useEffect(() => {
    setAnalyticsUserProperties({
      deployment_type: deploymentTypeFor(window.location.hostname),
      auth_state: isAuthenticated ? "authenticated" : "anonymous",
      account_state: accountState,
      has_org: toAnalyticsFlag(hasOrg),
    });
  }, [isAuthenticated, accountState, hasOrg]);

  useEffect(() => {
    if (!isAuthenticated) {
      setAnalyticsUserProperties({ has_connected_host: "false" });
      return;
    }
    const controller = new AbortController();
    fetchT3Hosts(controller.signal)
      .then((hosts) => {
        if (controller.signal.aborted) return;
        setAnalyticsUserProperties({ has_connected_host: toAnalyticsFlag(hosts.length > 0) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("Could not sync the analytics host trait", error);
      });
    return () => {
      controller.abort();
    };
  }, [isAuthenticated]);
}

/**
 * Reports whether the signed-in user has a project; called from the workspace, which loads projects.
 * Unmounting (sign-out) resets the trait to "false".
 */
export function useAnalyticsProjectTrait(hasProject: boolean): void {
  useEffect(() => {
    setAnalyticsUserProperties({ has_project: toAnalyticsFlag(hasProject) });
    return () => {
      setAnalyticsUserProperties({ has_project: "false" });
    };
  }, [hasProject]);
}
