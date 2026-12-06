import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { OrganisationRole, Project } from "@bitig/core";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator } from "@bitig/core";
import { D1AccessTokenStore, D1OrganisationStore, D1UserStore } from "@bitig/storage-d1";
import { sha256Hex } from "../../../src/auth-crypto";
import type { T3Request } from "./context";
import type { MockT3ServerState, RecordedToolCall } from "./mock-state";

export const FOLDER = "/var/www/acme";
const PROJECT_TOOLS = new Set(["t3_project_list", "t3_project_create", "t3_project_delete"]);

/** Host-folder REST helpers bound to the running test request function and fake host. */
export function createHostFolderHelpers(request: T3Request, getMockState: () => MockT3ServerState) {
  async function createProject(name: string, key: string): Promise<Project> {
    const res = await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, key }),
    });
    expect(res.status).toBe(201);
    return res.json<Project>();
  }

  function registerFolder(projectId: string, body: unknown, headers?: Record<string, string>): Promise<Response> {
    return request(`/api/t3/projects/${projectId}/host-folder`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  function unregisterFolder(projectId: string, query = "", headers?: Record<string, string>): Promise<Response> {
    return request(`/api/t3/projects/${projectId}/host-folder${query}`, { method: "DELETE", headers: { ...headers } });
  }

  function checkFolder(body: unknown, headers?: Record<string, string>): Promise<Response> {
    return request("/api/t3/host-folders/check", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
  }

  function projectToolCalls(): RecordedToolCall[] {
    return getMockState().toolCalls.filter((call) => PROJECT_TOOLS.has(call.name));
  }

  /** A personal access token for a member of the default organisation with the given role. */
  async function memberAuthHeader(role: OrganisationRole, platformAdmin = false): Promise<string> {
    const user = await new D1UserStore(env.DB).create({
      email: `${role}-${defaultIdGenerator()}@bitig.test`,
      username: `${role}${String(Date.now())}`,
      displayName: `Org ${role}`,
    });
    if (platformAdmin) await new D1UserStore(env.DB).update(user.id, { platformRole: "admin" });
    await new D1OrganisationStore(env.DB).addMember(DEFAULT_ORGANISATION_ID, user.id, role);
    const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
    await new D1AccessTokenStore(env.DB).create({
      userId: user.id,
      orgId: DEFAULT_ORGANISATION_ID,
      name: `${role} token`,
      tokenHash: await sha256Hex(rawToken),
      prefix: rawToken.slice(0, 8),
    });
    return `Bearer ${rawToken}`;
  }

  return { createProject, registerFolder, unregisterFolder, checkFolder, projectToolCalls, memberAuthHeader };
}
