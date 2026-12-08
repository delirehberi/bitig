import { hrefForDocs, parseDocsPath } from "./docs-paths";

export type Route =
  | { readonly name: "landing" }
  | { readonly name: "docs"; readonly version?: string; readonly slug?: string }
  | { readonly name: "overview"; readonly taskRef?: string }
  | { readonly name: "projects"; readonly archived?: true; readonly taskRef?: string }
  | {
      readonly name: "tasks";
      readonly projectId?: string;
      readonly needsHuman?: true;
      readonly awaitingApproval?: true;
      /** Shows only the tasks waiting on unfinished dependencies. */
      readonly blocked?: true;
      /** The task open in the detail view: its ticket code (`BIT-64`), or its ID while it has none. */
      readonly taskRef?: string;
    }
  | {
      /** Full-page task detail view at `/tasks/:ref`, with optional `?task=` modal quick-peek. */
      readonly name: "task";
      readonly ref: string;
      readonly taskRef?: string;
    }
  | { readonly name: "webhooks"; readonly projectId?: string; readonly taskRef?: string }
  /** Conversations across all projects at `/conversations/:threadId?`; a thread without a project opens here (#BIT-272, #BIT-277). */
  | { readonly name: "conversations"; readonly threadId?: string; readonly taskRef?: string }
  /**
   * Conversations of one project at `/projects/:key/conversations/:threadId?`; the thread is the
   * Bitig thread ID, and the project is matched by its key (or its ID when it has no key).
   */
  | {
      readonly name: "project_conversations";
      readonly projectKey: string;
      readonly threadId?: string;
      readonly taskRef?: string;
    }
  | {
      /** Work queues: planning, active and finished queues (`/queue`). */
      readonly name: "queue";
      /** `?new=1` puts the cursor in the Start work prompt on arrival. */
      readonly focusPrompt?: true;
      readonly taskRef?: string;
    }
  | { readonly name: "settings"; readonly taskRef?: string }
  | { readonly name: "reports"; readonly taskRef?: string }
  | { readonly name: "profile"; readonly taskRef?: string }
  | { readonly name: "settings_profile"; readonly taskRef?: string }
  | { readonly name: "settings_security"; readonly taskRef?: string }
  | { readonly name: "org_settings"; readonly slug: string; readonly taskRef?: string }
  | { readonly name: "org_members"; readonly slug: string; readonly taskRef?: string }
  | { readonly name: "admin_users"; readonly taskRef?: string }
  | { readonly name: "login"; readonly next?: string; readonly invite?: string }
  | { readonly name: "register"; readonly next?: string; readonly invite?: string }
  | { readonly name: "not_found" };

/** The route variant that renders the public documentation site (#BIT-413). */
export type DocsRoute = Extract<Route, { readonly name: "docs" }>;

/** The route variants that render the Conversations screen (#BIT-272). */
export type ConversationsRoute = Extract<Route, { readonly name: "conversations" | "project_conversations" }>;

type StaticTaskRouteName =
  "overview" | "settings" | "reports" | "profile" | "settings_profile" | "settings_security" | "admin_users";

const ARCHIVED_PARAM = "archived";
const PROJECT_PARAM = "project";
const NEEDS_PARAM = "needs";
const NEEDS_HUMAN_VALUE = "human";
const AWAITING_PARAM = "awaiting";
const AWAITING_APPROVAL_VALUE = "approval";
const BLOCKED_PARAM = "blocked";
export const TASK_PARAM = "task";
const NEXT_PARAM = "next";
const INVITE_PARAM = "invite";
const NEW_PARAM = "new";
const NEW_QUEUE_VALUE = "1";

const LOGIN_PATH = "/login";
const REGISTER_PATH = "/register";
const APP_PATH = "/app";
const REPORTS_PATH = "/reports";
const CONVERSATIONS_PATH = "/conversations";
const QUEUE_PATH = "/queue";
const ALL_CONVERSATIONS_PATTERN = /^\/conversations\/([^/]+)$/;
const PROJECT_CONVERSATIONS_PATTERN = /^\/projects\/([^/]+)\/conversations(?:\/([^/]+))?$/;

const STATIC_TASK_PATHS: Readonly<Record<StaticTaskRouteName, string>> = {
  overview: APP_PATH,
  settings: "/settings",
  reports: REPORTS_PATH,
  profile: "/profile",
  settings_profile: "/settings/profile",
  settings_security: "/settings/security",
  admin_users: "/admin/users",
};

const PATH_TO_STATIC_TASK_ROUTE = new Map<string, StaticTaskRouteName>(
  (Object.entries(STATIC_TASK_PATHS) as [StaticTaskRouteName, string][]).map(([name, path]) => [path, name]),
);

const TASK_MODAL_ROUTES: ReadonlySet<Route["name"]> = new Set<Route["name"]>([
  "overview",
  "projects",
  "tasks",
  "task",
  "webhooks",
  "queue",
  "settings",
  "reports",
  "profile",
  "settings_profile",
  "settings_security",
  "org_settings",
  "org_members",
  "admin_users",
]);

export function supportsTaskModal(routeName: Route["name"]): boolean {
  return TASK_MODAL_ROUTES.has(routeName);
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment).trim();
  } catch {
    return "";
  }
}

export function trimTrailingSlash(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

function safeNextPath(next: string | null | undefined): string | undefined {
  if (!next?.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return undefined;
  return next;
}

export function withQuery(pathname: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

interface TaskParamSpread {
  readonly taskRef?: string;
}

function parseTaskOrOrgPath(trimmed: string, task: TaskParamSpread): Route | null {
  const taskPageMatch = /^\/tasks\/([^/]+)$/.exec(trimmed);
  if (taskPageMatch) {
    const ref = decodeSegment(taskPageMatch[1] ?? "");
    if (ref) return { name: "task", ref, ...task };
  }
  const orgMatch = /^\/orgs\/([^/]+)\/(settings|members)$/.exec(trimmed);
  if (!orgMatch) return null;
  const slug = decodeURIComponent(orgMatch[1] ?? "");
  if (!slug) return null;
  return orgMatch[2] === "settings" ? { name: "org_settings", slug, ...task } : { name: "org_members", slug, ...task };
}

function parseConversationsPath(trimmed: string, task: TaskParamSpread): Route | null {
  const projectMatch = PROJECT_CONVERSATIONS_PATTERN.exec(trimmed);
  if (projectMatch) {
    const projectKey = decodeSegment(projectMatch[1] ?? "");
    const threadId = decodeSegment(projectMatch[2] ?? "");
    if (projectKey) {
      return { name: "project_conversations", projectKey, ...(threadId ? { threadId } : {}), ...task };
    }
  }
  const allMatch = ALL_CONVERSATIONS_PATTERN.exec(trimmed);
  if (allMatch) {
    const threadId = decodeSegment(allMatch[1] ?? "");
    if (threadId) return { name: "conversations", threadId, ...task };
  }
  return null;
}

function parseTasksQuery(params: URLSearchParams, task: TaskParamSpread): Route {
  const projectId = params.get(PROJECT_PARAM);
  return {
    name: "tasks",
    ...(projectId ? { projectId } : {}),
    ...(params.get(NEEDS_PARAM) === NEEDS_HUMAN_VALUE ? { needsHuman: true as const } : {}),
    ...(params.get(AWAITING_PARAM) === AWAITING_APPROVAL_VALUE ? { awaitingApproval: true as const } : {}),
    ...(params.get(BLOCKED_PARAM) === "true" ? { blocked: true as const } : {}),
    ...task,
  };
}

function parseAuthPath(trimmed: string, params: URLSearchParams): Route | null {
  if (trimmed !== LOGIN_PATH && trimmed !== REGISTER_PATH) return null;
  const next = safeNextPath(params.get(NEXT_PARAM));
  const invite = params.get(INVITE_PARAM)?.trim();
  return {
    name: trimmed === LOGIN_PATH ? "login" : "register",
    ...(next ? { next } : {}),
    ...(invite ? { invite } : {}),
  };
}

function parseNamedPath(trimmed: string, params: URLSearchParams, task: TaskParamSpread): Route {
  if (trimmed === "/projects") {
    return { name: "projects", ...(params.get(ARCHIVED_PARAM) === "true" ? { archived: true as const } : {}), ...task };
  }
  if (trimmed === "/tasks") return parseTasksQuery(params, task);
  if (trimmed === "/webhooks") {
    const projectId = params.get(PROJECT_PARAM);
    return { name: "webhooks", ...(projectId ? { projectId } : {}), ...task };
  }
  if (trimmed === CONVERSATIONS_PATH) return { name: "conversations", ...task };
  if (trimmed === QUEUE_PATH) {
    return {
      name: "queue",
      ...(params.get(NEW_PARAM) === NEW_QUEUE_VALUE ? { focusPrompt: true as const } : {}),
      ...task,
    };
  }
  return { name: "not_found" };
}

export function parseRoute(pathname: string, search: string): Route {
  const params = new URLSearchParams(search);
  const taskRef = params.get(TASK_PARAM)?.trim();
  const task: TaskParamSpread = taskRef ? { taskRef } : {};
  const trimmed = trimTrailingSlash(pathname);
  if (trimmed === "/") return { name: "landing" };

  const docsRoute = parseDocsPath(trimmed, decodeSegment);
  if (docsRoute) return docsRoute;

  const staticName = PATH_TO_STATIC_TASK_ROUTE.get(trimmed);
  if (staticName) return { name: staticName, ...task };

  return (
    parseAuthPath(trimmed, params) ??
    parseTaskOrOrgPath(trimmed, task) ??
    parseConversationsPath(trimmed, task) ??
    parseNamedPath(trimmed, params, task)
  );
}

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

type WorkspaceParamRoute = Extract<Route, { readonly name: "projects" | "tasks" | "task" | "webhooks" | "queue" }>;
type ScopedRoute = Extract<
  Route,
  { readonly name: "org_settings" | "org_members" | "conversations" | "project_conversations" | "login" | "register" }
>;

const WORKSPACE_PARAM_NAMES = new Set<string>(["projects", "tasks", "task", "webhooks", "queue"]);

function isWorkspaceParamRoute(route: Route): route is WorkspaceParamRoute {
  return WORKSPACE_PARAM_NAMES.has(route.name);
}

function hrefForWorkspaceParamRoute(route: WorkspaceParamRoute): string {
  switch (route.name) {
    case "projects":
      return hrefWithTaskRef("/projects", route.taskRef, (p) => {
        if (route.archived) p.set(ARCHIVED_PARAM, "true");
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
