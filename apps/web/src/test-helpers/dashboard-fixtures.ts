import { vi } from "vitest";

export const TEST_USER = "admin";

export const PROJECT_A = {
  id: "01940000-0000-7000-8000-00000000000a",
  name: "Alpha",
  description: "",
  kind: "hobby",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

export const PROJECT_B = {
  ...PROJECT_A,
  id: "01940000-0000-7000-8000-00000000000b",
  name: "Beta",
};

export const TASK_A = {
  id: "01940000-0000-7000-8000-0000000000a1",
  projectId: PROJECT_A.id,
  title: "Alpha task",
  description: "",
  status: "todo",
  isPublic: false,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

export const TASK_B = {
  ...TASK_A,
  id: "01940000-0000-7000-8000-0000000000b1",
  projectId: PROJECT_B.id,
  title: "Beta task",
};

interface MockApiState {
  signedIn: boolean;
  lastDismissedAt: string;
  readonly healthData: { status: string; version: string; storageMode: string };
  readonly projectsData: unknown[];
  readonly tasksData: unknown[];
  readonly webhooksData: Record<string, unknown>[];
}

function resolveRequestUrl(input: string | URL | Request): string {
  if (typeof input === "string") return input;
  if (input instanceof Request) return input.url;
  return input.toString();
}

function handleAuthRoute(url: string, state: MockApiState): Response | null {
  if (url.includes("/api/auth/session")) {
    return state.signedIn
      ? Response.json({ user: TEST_USER })
      : Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (url.includes("/api/auth/challenge")) {
    return Response.json({
      event: { kind: 22242, created_at: 1, content: "Sign in to Bitig", tags: [["challenge", "nonce"]] },
    });
  }
  if (url.includes("/api/auth/nostr")) {
    state.signedIn = true;
    return Response.json({ user: TEST_USER });
  }
  if (url.includes("/api/auth/logout")) {
    state.signedIn = false;
    return new Response(null, { status: 204 });
  }
  if (url.includes("/api/") && !state.signedIn) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  return null;
}

function handleProjectsRoute(init: RequestInit | undefined, url: string, projectsData: unknown[]): Response {
  if (init?.method === "PATCH") {
    const id = decodeURIComponent(url.split("/").pop() ?? "");
    const existing = (projectsData as { id: string }[]).find((p) => p.id === id);
    if (!existing) return Response.json({ error: "not_found" }, { status: 404 });
    const patch = JSON.parse(init.body as string) as Record<string, unknown>;
    return Response.json({ ...existing, ...patch, updatedAt: new Date().toISOString() }, { status: 200 });
  }
  if (init?.method === "POST") {
    const body = JSON.parse(init.body as string) as { name: string; kind?: string };
    return Response.json(
      {
        id: "01940000-0000-7000-8000-000000000001",
        name: body.name,
        description: "",
        kind: body.kind ?? "hobby",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      { status: 201 },
    );
  }
  return Response.json(projectsData, { status: 200 });
}

function handleTaskAttachmentsRoute(url: string, init: RequestInit | undefined): Response {
  if (init?.method !== "POST") return Response.json([], { status: 200 });
  const parts = url.split("/");
  const taskId = decodeURIComponent(parts[parts.length - 2] ?? "");
  const body = JSON.parse(init.body as string) as { name: string; mimeType?: string; data: string };
  return Response.json(
    {
      id: "01940000-0000-7000-8000-000000000088",
      taskId,
      name: body.name,
      mimeType: body.mimeType ?? "text/plain",
      size: Math.max(1, body.data.length),
      createdAt: new Date().toISOString(),
      createdBy: "you",
    },
    { status: 201 },
  );
}

function patchTaskItem(url: string, init: RequestInit, tasksData: unknown[]): Response {
  const id = decodeURIComponent(url.split("/").pop() ?? "");
  const existing = (tasksData as { id: string }[]).find((t) => t.id === id);
  if (!existing) return Response.json({ error: "not_found" }, { status: 404 });
  const patch = JSON.parse(init.body as string) as Record<string, unknown>;
  const merged = Object.fromEntries(
    Object.entries<unknown>({ ...existing, ...patch }).filter(([, value]) => value !== null),
  );
  return Response.json({ ...merged, updatedAt: new Date().toISOString() }, { status: 200 });
}

function postTaskItem(url: string, init: RequestInit): Response {
  const now = new Date().toISOString();
  if (url.endsWith("/complete")) {
    return Response.json(
      {
        id: "01940000-0000-7000-8000-000000000002",
        projectId: "01940000-0000-7000-8000-000000000001",
        title: "Test Task",
        description: "",
        status: "done",
        isPublic: false,
        createdAt: now,
        updatedAt: now,
      },
      { status: 200 },
    );
  }
  const body = JSON.parse(init.body as string) as { title: string; projectId: string };
  return Response.json(
    {
      id: "01940000-0000-7000-8000-000000000002",
      projectId: body.projectId,
      title: body.title,
      description: "",
      status: "todo",
      isPublic: false,
      createdAt: now,
      updatedAt: now,
    },
    { status: 201 },
  );
}

function handleTasksRoute(url: string, init: RequestInit | undefined, tasksData: unknown[]): Response {
  if (url.endsWith("/comments") || url.endsWith("/checkpoints")) return Response.json([], { status: 200 });
  if (url.endsWith("/attachments")) return handleTaskAttachmentsRoute(url, init);
  if (init?.method === "PATCH") return patchTaskItem(url, init, tasksData);
  if (init?.method === "POST") return postTaskItem(url, init);
  return Response.json(tasksData, { status: 200 });
}

function applyWebhookNullablePatch(patch: Record<string, unknown>, updated: Record<string, unknown>): void {
  if ("defaultPriority" in patch) {
    if (patch.defaultPriority === null) delete updated.defaultPriority;
    else updated.defaultPriority = patch.defaultPriority;
  }
  if ("defaultLabels" in patch) {
    if (patch.defaultLabels === null) delete updated.defaultLabels;
    else updated.defaultLabels = patch.defaultLabels;
  }
  if ("mapping" in patch) {
    if (patch.mapping === null) delete updated.mapping;
    else updated.mapping = patch.mapping;
  }
}

function patchWebhookItem(url: string, init: RequestInit, webhooksData: Record<string, unknown>[]): Response {
  const id = decodeURIComponent(url.split("/").pop() ?? "");
  const index = webhooksData.findIndex((w) => w.id === id);
  const existing = webhooksData[index];
  if (index === -1 || !existing) return Response.json({ error: "not_found" }, { status: 404 });
  const patch = JSON.parse(init.body as string) as Record<string, unknown>;
  const updated: Record<string, unknown> = {
    ...existing,
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.provider !== undefined ? { provider: patch.provider } : {}),
    ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
    ...(patch.regenerateToken === true ? { token: "whk_ffffffffffffffffffffffffffffffff" } : {}),
    updatedAt: new Date().toISOString(),
  };
  applyWebhookNullablePatch(patch, updated);
  webhooksData[index] = updated;
  return Response.json(updated, { status: 200 });
}

function createWebhookItem(init: RequestInit, webhooksData: Record<string, unknown>[]): Response {
  const body = JSON.parse(init.body as string) as Record<string, unknown>;
  const now = new Date().toISOString();
  const created = {
    id: "01940000-0000-7000-8000-000000000099",
    projectId: body.projectId,
    name: body.name,
    provider: body.provider ?? "generic",
    token: "whk_0123456789abcdef0123456789abcdef",
    enabled: body.enabled ?? true,
    ...(body.defaultPriority ? { defaultPriority: body.defaultPriority } : {}),
    ...(body.defaultLabels ? { defaultLabels: body.defaultLabels } : {}),
    ...(body.mapping ? { mapping: body.mapping } : {}),
    triggerCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  webhooksData.push(created);
  return Response.json(created, { status: 201 });
}

function handleWebhooksRoute(
  url: string,
  init: RequestInit | undefined,
  webhooksData: Record<string, unknown>[],
): Response {
  if (init?.method === "DELETE") return new Response(null, { status: 204 });
  if (init?.method === "PATCH") return patchWebhookItem(url, init, webhooksData);
  if (init?.method === "POST") return createWebhookItem(init, webhooksData);
  return Response.json(webhooksData, { status: 200 });
}

function handleWhereYouLeftOffRoute(
  url: string,
  init: RequestInit | undefined,
  state: MockApiState,
): Response | undefined {
  if (url.endsWith("/api/me/where-you-left-off/dismiss") && init?.method === "POST") {
    state.lastDismissedAt = new Date().toISOString();
    return Response.json({ lastDismissedAt: state.lastDismissedAt }, { status: 200 });
  }
  if (!url.endsWith("/api/me/where-you-left-off")) return undefined;
  return Response.json({ lastDismissedAt: state.lastDismissedAt }, { status: 200 });
}

function dispatchDashboardFetch(input: string | URL | Request, init: RequestInit | undefined, state: MockApiState) {
  const url = resolveRequestUrl(input);
  if (url.includes("/health")) return Response.json(state.healthData, { status: 200 });
  const authRes = handleAuthRoute(url, state);
  if (authRes) return authRes;
  const whereYouLeftOffResponse = handleWhereYouLeftOffRoute(url, init, state);
  if (whereYouLeftOffResponse) return whereYouLeftOffResponse;
  if (url.includes("/api/t3/runs")) return Response.json({ runs: [], activeSessions: [] }, { status: 200 });
  if (url.includes("/api/projects")) return handleProjectsRoute(init, url, state.projectsData);
  if (url.includes("/api/tasks")) return handleTasksRoute(url, init, state.tasksData);
  if (url.includes("/api/webhooks")) return handleWebhooksRoute(url, init, state.webhooksData);
  return new Response(null, { status: 404 });
}

export function stubApi(responses: {
  health?: { status: string; version: string; storageMode: string };
  projects?: unknown[];
  tasks?: unknown[];
  lastDismissedAt?: string;
  webhooks?: unknown[];
  /** Whether the browser starts with a valid session cookie; defaults to signed in. */
  signedIn?: boolean;
}) {
  vi.stubGlobal("nostr", {
    signEvent: vi.fn((event: Record<string, unknown>) =>
      Promise.resolve({ ...event, id: "a".repeat(64), pubkey: TEST_USER, sig: "b".repeat(128) }),
    ),
  });
  const state: MockApiState = {
    signedIn: responses.signedIn ?? true,
    lastDismissedAt: responses.lastDismissedAt ?? new Date().toISOString(),
    healthData: responses.health ?? { status: "ok", version: "0.4.1", storageMode: "cloudflare" },
    projectsData: responses.projects ?? [],
    tasksData: responses.tasks ?? [],
    webhooksData: [...(responses.webhooks ?? [])] as Record<string, unknown>[],
  };
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string | URL | Request, init?: RequestInit) =>
      Promise.resolve(dispatchDashboardFetch(input, init, state)),
    ),
  );
}
