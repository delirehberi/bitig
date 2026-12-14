import { hrefForDocs } from "./docs-paths";
import { appendProjectTabParam } from "./project-route";
import { TASK_PARAM, withQuery, type ConversationsRoute, type Route } from "./route-codec";

const ARCHIVED_PARAM = "archived";
const PROJECT_PARAM = "project";
const NEEDS_PARAM = "needs";
const NEEDS_HUMAN_VALUE = "human";
const AWAITING_PARAM = "awaiting";
const AWAITING_APPROVAL_VALUE = "approval";
const BLOCKED_PARAM = "blocked";
const STALLED_PARAM = "stalled";
const NEXT_PARAM = "next";
const INVITE_PARAM = "invite";
const NEW_PARAM = "new";
const NEW_QUEUE_VALUE = "1";
const LOGIN_PATH = "/login";
const REGISTER_PATH = "/register";
const APP_PATH = "/app";
const CONVERSATIONS_PATH = "/conversations";
const QUEUE_PATH = "/queue";

type StaticTaskRouteName =
  "overview" | "settings" | "reports" | "profile" | "settings_profile" | "settings_security" | "admin_users";

const STATIC_TASK_PATHS: Readonly<Record<StaticTaskRouteName, string>> = {
  overview: APP_PATH,
  settings: "/settings",
  reports: "/reports",
  profile: "/profile",
  settings_profile: "/settings/profile",
  settings_security: "/settings/security",
  admin_users: "/admin/users",
};

type WorkspaceParamRoute = Extract<
  Route,
  { readonly name: "projects" | "project" | "tasks" | "task" | "webhooks" | "queue" }
>;
type ScopedRoute = Extract<
  Route,
  { readonly name: "org_settings" | "org_members" | "conversations" | "project_conversations" | "login" | "register" }
>;

const WORKSPACE_PARAM_NAMES = new Set<string>(["projects", "project", "tasks", "task", "webhooks", "queue"]);

function hrefWithTaskRef(
  pathname: string,
  taskRef: string | undefined,
  extra?: (params: URLSearchParams) => void,
): string {
  const params = new URLSearchParams();
  extra?.(params);
  if (taskRef) params.set(TASK_PARAM, taskRef);
  return withQuery(pathname, params);
}

function hrefForTasks(route: Extract<Route, { readonly name: "tasks" }>): string {
  return hrefWithTaskRef("/tasks", route.taskRef, (params) => {
    if (route.projectId) params.set(PROJECT_PARAM, route.projectId);
    if (route.needsHuman) params.set(NEEDS_PARAM, NEEDS_HUMAN_VALUE);
    if (route.awaitingApproval) params.set(AWAITING_PARAM, AWAITING_APPROVAL_VALUE);
    if (route.blocked) params.set(BLOCKED_PARAM, "true");
    if (route.stalled) params.set(STALLED_PARAM, "true");
  });
}

function hrefForAuth(route: Extract<Route, { readonly name: "login" | "register" }>): string {
  const params = new URLSearchParams();
  if (route.next) params.set(NEXT_PARAM, route.next);
  if (route.invite) params.set(INVITE_PARAM, route.invite);
  return withQuery(route.name === "login" ? LOGIN_PATH : REGISTER_PATH, params);
}

function hrefForConversations(route: ConversationsRoute): string {
  if (route.name === "conversations") {
    const path = route.threadId ? `${CONVERSATIONS_PATH}/${encodeURIComponent(route.threadId)}` : CONVERSATIONS_PATH;
    return hrefWithTaskRef(path, route.taskRef);
  }
  const base = `/projects/${encodeURIComponent(route.projectKey)}/conversations`;
  const path = route.threadId ? `${base}/${encodeURIComponent(route.threadId)}` : base;
  return hrefWithTaskRef(path, route.taskRef);
}

function isStaticTaskRoute(route: Route): route is Extract<Route, { readonly name: StaticTaskRouteName }> {
  return Object.hasOwn(STATIC_TASK_PATHS, route.name);
}

function isWorkspaceParamRoute(route: Route): route is WorkspaceParamRoute {
  return WORKSPACE_PARAM_NAMES.has(route.name);
}

function hrefForWorkspaceParamRoute(route: WorkspaceParamRoute): string {
  switch (route.name) {
    case "projects":
      return hrefWithTaskRef("/projects", route.taskRef, (p) => {
        if (route.archived) p.set(ARCHIVED_PARAM, "true");
      });
    case "project":
      return hrefWithTaskRef(`/projects/${encodeURIComponent(route.ref)}`, route.taskRef, (p) => {
        appendProjectTabParam(p, route.tab);
      });
    case "tasks":
      return hrefForTasks(route);
    case "task":
      return hrefWithTaskRef(`/tasks/${encodeURIComponent(route.ref)}`, route.taskRef);
    case "webhooks":
      return hrefWithTaskRef("/webhooks", route.taskRef, (p) => {
        if (route.projectId) p.set(PROJECT_PARAM, route.projectId);
      });
    case "queue":
      return hrefWithTaskRef(QUEUE_PATH, route.taskRef, (p) => {
        if (route.focusPrompt) p.set(NEW_PARAM, NEW_QUEUE_VALUE);
      });
  }
}

function hrefForScopedRoute(route: ScopedRoute): string {
  if (route.name === "org_settings" || route.name === "org_members") {
    const sub = route.name === "org_settings" ? "settings" : "members";
    return hrefWithTaskRef(`/orgs/${encodeURIComponent(route.slug)}/${sub}`, route.taskRef);
  }
  if (route.name === "conversations" || route.name === "project_conversations") {
    return hrefForConversations(route);
  }
  return hrefForAuth(route);
}

export function hrefFor(route: Route): string {
  if (route.name === "landing") return "/";
  if (route.name === "docs") return hrefForDocs(route);
  if (route.name === "not_found") return APP_PATH;
  if (isStaticTaskRoute(route)) {
    return hrefWithTaskRef(STATIC_TASK_PATHS[route.name], route.taskRef);
  }
  if (isWorkspaceParamRoute(route)) {
    return hrefForWorkspaceParamRoute(route);
  }
  return hrefForScopedRoute(route);
}
