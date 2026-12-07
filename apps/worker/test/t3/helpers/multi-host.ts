import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { OrganisationRole } from "@bitig/core";
import { DEFAULT_ORGANISATION_ID, defaultIdGenerator } from "@bitig/core";
import { D1AccessTokenStore, D1OrganisationStore, D1UserStore } from "@bitig/storage-d1";
import { createApp } from "../../../src/index";
import { sha256Hex } from "../../../src/auth-crypto";
import { TEST_AUTH_HEADER } from "../../constants";
import { BASE_URL } from "./constants";
import { createMockState, getTestClientIp, resetT3Database } from "./context";
import { createMockT3Fetch } from "./mock-server";
import type { MockT3ServerState } from "./mock-state";

export const HOST_A_ORIGIN = "https://t3-host-a.example.test";
export const HOST_A_MCP_URL = `${HOST_A_ORIGIN}/mcp`;
export const HOST_B_ORIGIN = "https://t3-host-b.example.test";
export const HOST_B_MCP_URL = `${HOST_B_ORIGIN}/mcp`;

export interface MultiHostContext {
  hostAState: MockT3ServerState;
  hostBState: MockT3ServerState;
  multiApp: ReturnType<typeof createApp>;
  testClientIp: string;
}

/** Fresh database plus two fake T3 hosts (A and B) behind one app. */
export async function createMultiHostContext(): Promise<MultiHostContext> {
  await resetT3Database();
  const hostAState = createMockState({
    origin: HOST_A_ORIGIN,
    accessToken: "token-host-a-v1",
    clientId: "client-host-a",
    remoteProjects: [{ id: "t3-proj-a", title: "Alpha", workspaceRoot: "~/www/Alpha" }],
  });
  const hostBState = createMockState({
    origin: HOST_B_ORIGIN,
    accessToken: "token-host-b-v1",
    clientId: "client-host-b",
    remoteProjects: [{ id: "t3-proj-b", title: "Beta", workspaceRoot: "/var/www/Beta" }],
  });
  const fetchA = createMockT3Fetch(hostAState);
  const fetchB = createMockT3Fetch(hostBState);
  const multiFetch: typeof fetch = (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === HOST_A_ORIGIN) return fetchA(input, init);
    if (url.origin === HOST_B_ORIGIN) return fetchB(input, init);
    return Promise.resolve(new Response("Unknown T3 host origin", { status: 404 }));
  };
  const multiApp = createApp({ t3Fetch: multiFetch });
  // The app creates the user tables on its first request; tests that start from
  // the token helpers need them before any other request has run.
  await multiApp.request(
    `${BASE_URL}/api/projects`,
    {
      headers: { Authorization: TEST_AUTH_HEADER, "cf-connecting-ip": getTestClientIp() },
    },
    env,
  );
  return { hostAState, hostBState, multiApp, testClientIp: getTestClientIp() };
}

function extractSseData(raw: string): string {
  const line = raw.split("\n").find((l) => l.startsWith("data: "));
  return line ? line.slice("data: ".length) : raw;
}

function parseMcpSsePayload(raw: string): { isError?: boolean; text: string } {
  const parsed = JSON.parse(extractSseData(raw)) as {
    result?: { isError?: boolean; content?: { type: string; text: string }[] };
    error?: { message?: string };
  };
  if (parsed.error) {
    return { isError: true, text: parsed.error.message ?? JSON.stringify(parsed.error) };
  }
  const result = parsed.result;
  if (!result) return { text: "" };
  const firstItem = result.content?.[0];
  const text = firstItem ? firstItem.text : "";
  return result.isError !== undefined ? { isError: result.isError, text } : { text };
}

/** Request helpers bound to the current app and client IP of the running test. */
export function createMultiHostRequests(getApp: () => ReturnType<typeof createApp>, getClientIp: () => string) {
  function multiRequest(path: string, init?: RequestInit): Promise<Response> {
    const headers = new Headers(init?.headers);
    if (!headers.has("Authorization")) {
      headers.set("Authorization", TEST_AUTH_HEADER);
    }
    if (!headers.has("cf-connecting-ip")) {
      headers.set("cf-connecting-ip", getClientIp());
    }
    return Promise.resolve(getApp().request(`${BASE_URL}${path}`, { ...init, headers }, env));
  }

  async function authorizeHost(input: {
    mcpUrl: string;
    hostId?: string;
    label?: string;
    kind?: "user" | "container";
    projectsRoot?: string;
  }): Promise<string | null> {
    const startRes = await multiRequest("/api/t3/oauth/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    expect(startRes.status).toBe(200);
    const { state } = await startRes.json<{ authorizationUrl: string; state: string }>();
    const callbackRes = await getApp().request(
      `${BASE_URL}/api/t3/oauth/callback?code=auth-code-xyz&state=${encodeURIComponent(state)}`,
      { method: "GET" },
      env,
    );
    expect(callbackRes.status).toBe(302);
    return callbackRes.headers.get("location");
  }

  async function multiMcpCall(
    name: string,
    args: Record<string, unknown>,
    headers?: Record<string, string>,
  ): Promise<{ isError?: boolean; text: string }> {
    const res = await multiRequest("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    });
    expect(res.status).toBe(200);
    return parseMcpSsePayload(await res.text());
  }

  return { multiRequest, authorizeHost, multiMcpCall };
}

export async function createOrgMemberToken(role: OrganisationRole, platformAdmin = false): Promise<string> {
  const suffix = defaultIdGenerator().replaceAll("-", "").slice(-12);
  const user = await new D1UserStore(env.DB).create({
    email: `${role}-${defaultIdGenerator()}@bitig.test`,
    username: `${role}${suffix}`,
    displayName: `Org ${role}`,
  });
  if (platformAdmin) {
    await new D1UserStore(env.DB).update(user.id, { platformRole: "admin" });
  }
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

export async function createOutsiderOwnerToken(): Promise<string> {
  const suffix = defaultIdGenerator().replaceAll("-", "").slice(-12);
  const outsider = await new D1UserStore(env.DB).create({
    email: `outsider-${defaultIdGenerator()}@bitig.test`,
    username: `outsider${suffix}`,
    displayName: "Outsider Owner",
  });
  const otherOrg = await new D1OrganisationStore(env.DB).create(
    {
      name: "Outsider Org",
      slug: `outsider-${suffix}`,
    },
    outsider.id,
  );
  const rawToken = `btg_${defaultIdGenerator().replaceAll("-", "")}`;
  await new D1AccessTokenStore(env.DB).create({
    userId: outsider.id,
    orgId: otherOrg.id,
    name: "outsider owner token",
    tokenHash: await sha256Hex(rawToken),
    prefix: rawToken.slice(0, 8),
  });
  return `Bearer ${rawToken}`;
}
