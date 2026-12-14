import type { StorageMode } from "@bitig/core";
import { lazy, Suspense, useEffect } from "react";
import { useWorkspaceState } from "./app/useWorkspaceState";
import { WorkspaceMainContent } from "./app/WorkspaceMainContent";
import type { WorkspaceRoute } from "./app/workspace-routing";
import { AuthProvider } from "./auth/auth-context";
import { LoginPage } from "./auth/LoginPage";
import { OnboardingPage } from "./auth/OnboardingPage";
import { RegisterPage } from "./auth/RegisterPage";
import { useAuth } from "./auth/useAuth";
import { Header } from "./components/Header";
import { Rail } from "./components/Rail";
import { TaskBasketBar } from "./components/tasks/TaskBasketBar";
import { FeatureFlagsProvider } from "./domain/feature-context";
import { DEFAULT_MODE } from "./domain/modes";
import { RunProfilesProvider } from "./domain/run-profiles-context";
import { RoleOptionsProvider } from "./domain/task-roles-context";
import { TaskBasketProvider } from "./domain/task-basket-context";
import { TaskMentionsProvider } from "./domain/task-mentions-context";
import { WorkStallsProvider } from "./domain/WorkStallsProvider";
import { useAnalyticsUserSync, usePageViewTracking } from "./hooks/useAnalytics";
import { useFeatureFlags } from "./hooks/useFeatureFlags";
import { useHealth, type HealthState } from "./hooks/useHealth";
import { LandingPage } from "./landing/LandingPage";
import { hrefFor, navigate, useLocationHref, useRoute, type Route } from "./routing/router";

/** Loaded on demand so `/docs` adds nothing to the workspace bundle and makes no Worker calls. */
const DocsApp = lazy(() => import("./docs/DocsApp").then((module) => ({ default: module.DocsApp })));

interface WorkspaceProps {
  readonly mode: StorageMode;
  readonly health: HealthState;
  readonly route: WorkspaceRoute;
}

function workspaceColumnClass(activeTab: WorkspaceRoute["name"], isConversationsRoute: boolean): string {
  const taskClass = activeTab === "task" ? "md:h-dvh md:overflow-hidden" : "";
  const convClass = isConversationsRoute ? "h-dvh overflow-hidden" : "";
  return `flex min-w-0 flex-col ${taskClass} ${convClass}`;
}

function Workspace({ mode, health, route }: WorkspaceProps) {
  const state = useWorkspaceState(mode, health, route);
  const { railCollapsed, setRailCollapsed, routeFlags, collections, currentOrg } = state;
  const gridCols = railCollapsed ? "md:grid-cols-[minmax(0,1fr)]" : "md:grid-cols-[var(--rail-width)_minmax(0,1fr)]";

  return (
    <div
      data-testid="workspace-shell"
      data-rail-collapsed={railCollapsed ? "true" : "false"}
      className={`min-h-dvh md:grid ${gridCols}`}
    >
      {!railCollapsed && (
        <Rail
          activeTab={routeFlags.activeTab}
          onCollapse={() => {
            setRailCollapsed(true);
          }}
        />
      )}

      <div className={workspaceColumnClass(routeFlags.activeTab, routeFlags.isConversationsRoute)}>
        <Header
          mode={mode}
          health={health}
          searchQuery={state.searchQuery}
          onSearchChange={state.setSearchQuery}
          onExpandRail={
            railCollapsed
              ? () => {
                  setRailCollapsed(false);
                }
              : undefined
          }
        />

        <TaskMentionsProvider projects={collections.projectsState.projects} tasks={collections.tasksState.tasks}>
          <RunProfilesProvider enabled={mode === "cloudflare"} scopeKey={currentOrg?.id}>
            <RoleOptionsProvider orgSlug={mode === "cloudflare" ? currentOrg?.slug : undefined}>
              <WorkStallsProvider value={collections.stallsState}>
                <WorkspaceMainContent state={state} />
                <TaskBasketBar />
              </WorkStallsProvider>
            </RoleOptionsProvider>
          </RunProfilesProvider>
        </TaskMentionsProvider>
      </div>
    </div>
  );
}

function LoadingScreen({ label }: { readonly label: string }) {
  return (
    <p role="status" className="grid min-h-dvh place-items-center text-sm text-ink-3">
      {label}
    </p>
  );
}

/** Replaces the current history entry; used when a URL can't be shown as is. */
function Redirect({ to }: { readonly to: string }) {
  useEffect(() => {
    navigate(to, { replace: true });
  }, [to]);
  return <LoadingScreen label="Loading workspace…" />;
}

function unauthenticatedLoginHref(route: WorkspaceRoute, href: string): string {
  const next = route.name === "overview" && route.taskRef === undefined ? undefined : href;
  return hrefFor(next ? { name: "login", next } : { name: "login" });
}

function AuthenticatedPages({
  mode,
  health,
  route,
  href,
}: {
  readonly mode: StorageMode;
  readonly health: HealthState;
  readonly route: Exclude<Route, { name: "not_found" | "landing" | "docs" }>;
  readonly href: string;
}) {
  const { status, needsOnboarding } = useAuth();
  if (status === "checking") return <LoadingScreen label="Checking your session…" />;

  if (route.name === "login" || route.name === "register") {
    if (status === "authenticated") return <Redirect to={route.next ?? hrefFor({ name: "overview" })} />;
    return route.name === "login" ? (
      <LoginPage next={route.next} invite={route.invite} />
    ) : (
      <RegisterPage next={route.next} invite={route.invite} />
    );
  }

  if (status === "unauthenticated") return <Redirect to={unauthenticatedLoginHref(route, href)} />;
  if (needsOnboarding) return <OnboardingPage />;
  return <Workspace mode={mode} health={health} route={route} />;
}

/**
 * Picks the page for the current URL. With dashboard sign-in, every page but
 * /login and /register needs a session: signed-out visitors go to /login?next=<where they were>,
 * and signed-in visitors without an organisation go to onboarding.
 */
function Pages({ mode, health }: { readonly mode: StorageMode; readonly health: HealthState }) {
  const route = useRoute();
  const href = useLocationHref();
  const { passwordLogin } = useFeatureFlags();
  useAnalyticsUserSync();

  // App renders the landing page itself; this only narrows the route type.
  if (route.name === "not_found" || route.name === "landing" || route.name === "docs") {
    return <Redirect to={hrefFor({ name: "overview" })} />;
  }

  if (!passwordLogin) {
    if (route.name === "login" || route.name === "register") {
      return <Redirect to={route.next ?? hrefFor({ name: "overview" })} />;
    }
    return <Workspace mode={mode} health={health} route={route} />;
  }

  return <AuthenticatedPages mode={mode} health={health} route={route} href={href} />;
}

/**
 * The storage mode is chosen per deployment (the Worker's STORAGE_MODE var) and
 * reported by /health. Storage is only built once that answer is known, so no
 * requests go to a guessed backend; an unreachable Worker falls back to the default.
 */
function Dashboard() {
  const health = useHealth();

  if (health.kind === "checking") return <LoadingScreen label="Loading workspace…" />;

  const mode = health.kind === "online" ? health.storageMode : DEFAULT_MODE;

  return (
    <FeatureFlagsProvider mode={mode}>
      <TaskBasketProvider enabled={mode === "cloudflare"}>
        <SessionGate mode={mode} health={health} />
      </TaskBasketProvider>
    </FeatureFlagsProvider>
  );
}

function SessionGate({ mode, health }: { readonly mode: StorageMode; readonly health: HealthState }) {
  const { passwordLogin } = useFeatureFlags();
  return (
    <AuthProvider enabled={passwordLogin}>
      <Pages mode={mode} health={health} />
    </AuthProvider>
  );
}

/** `/` is the public landing page; it needs no Worker, so it renders before the health check. */
export function App() {
  usePageViewTracking();
  const route = useRoute();
  if (route.name === "landing") return <LandingPage />;
  if (route.name === "docs") {
    return (
      <Suspense fallback={<LoadingScreen label="Loading documentation…" />}>
        <DocsApp route={route} />
      </Suspense>
    );
  }
  return <Dashboard />;
}
