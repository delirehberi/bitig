export const SETTINGS_TEST_TIMESTAMP = "2026-11-10T10:00:00.000Z";

export const SETTINGS_PROJECT_WEB = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig Web",
  description: "",
  kind: "hobby" as const,
  key: "WEB",
  createdAt: SETTINGS_TEST_TIMESTAMP,
  updatedAt: SETTINGS_TEST_TIMESTAMP,
};

export const SETTINGS_PROJECT_API = {
  id: "01940000-0000-7000-8000-000000000002",
  name: "Worker API",
  description: "",
  kind: "hobby" as const,
  key: "API",
  createdAt: SETTINGS_TEST_TIMESTAMP,
  updatedAt: SETTINGS_TEST_TIMESTAMP,
};

export const SETTINGS_PROJECTS = [SETTINGS_PROJECT_WEB, SETTINGS_PROJECT_API];

export const SETTINGS_HOST_LAPTOP = {
  id: "host-laptop",
  label: "Laptop",
  mcpUrl: "https://laptop.example.com/mcp",
  kind: "user" as const,
  projectsRoot: "~/www",
  expiresAt: "2026-12-01T00:00:00.000Z",
  expiresInDays: 20,
  expiringSoon: false,
  expired: false,
  scope: "mcp:tools",
  connectedAt: SETTINGS_TEST_TIMESTAMP,
  updatedAt: SETTINGS_TEST_TIMESTAMP,
};

export const SETTINGS_HOST_SERVER = {
  id: "host-server",
  label: "Build Server",
  mcpUrl: "https://server.example.com/mcp",
  kind: "container" as const,
  projectsRoot: "/var/www",
  expiresAt: "2026-11-12T00:00:00.000Z",
  expiresInDays: 2,
  expiringSoon: true,
  expired: false,
  scope: "mcp:tools",
  connectedAt: SETTINGS_TEST_TIMESTAMP,
  updatedAt: SETTINGS_TEST_TIMESTAMP,
};

export const SETTINGS_HOSTS = [SETTINGS_HOST_LAPTOP, SETTINGS_HOST_SERVER];

export const SETTINGS_MAPPINGS = [
  {
    projectId: SETTINGS_PROJECT_WEB.id,
    hostId: "host-laptop",
    t3ProjectId: "t3-web",
    t3ProjectTitle: "Bitig Web",
    workspaceRoot: "~/www/bitig-web",
    updatedAt: SETTINGS_TEST_TIMESTAMP,
  },
];

export function settingsRequestUrl(input: RequestInfo | URL): string {
  return input instanceof Request ? input.url : input.toString();
}
