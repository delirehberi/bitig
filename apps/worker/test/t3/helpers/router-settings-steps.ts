import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { T3HostConnectionStatus } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import { createApp } from "../../../src/index";
import { decryptT3Token } from "../../../src/t3/crypto";
import { TEST_T3_ENCRYPTION_KEY } from "../../constants";
import { createMockT3Fetch } from "./mock-server";
import type { MockT3ServerState } from "./mock-state";
import type {
  createMultiHostRequests} from "./multi-host";
import {
  HOST_A_MCP_URL,
  HOST_A_ORIGIN,
  createOrgMemberToken,
  createOutsiderOwnerToken,
} from "./multi-host";

export const ROUTER_CF_BASE =
  "https://api.cloudflare.com/client/v4/accounts/8423a8bddcba5f61bc5f599e64bbdd62/ai/run";
export const ROUTER_OPENAI_BASE = "https://gateway.ai.cloudflare.com/v1/acc/gw/compat";
export const ROUTER_SECRET_TOKEN = "cf_SuperSecretRouterToken_AbCd9876";

export interface RouterCallRecord {
  url: string;
  auth: string | null;
  body: {
    model?: string;
    messages: { role: string; content: string }[];
    response_format?: Record<string, unknown>;
  };
}

export type RouterResponder = (url: string, body: unknown) => Promise<Response> | Response;

type MultiRequests = ReturnType<typeof createMultiHostRequests>;

export function defaultCfRouterResponse(): Response {
  return new Response(
    JSON.stringify({
      success: true,
      result: {
        response: {
          level: "fast",
          effort: "low",
          touches: ["packages/core/src/**"],
          parallelSafe: true,
          reason: "Scoped update inside packages/core.",
          confidence: 0.91,
        },
      },
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

export function createRouterFetchApp(hostAState: MockT3ServerState) {
  const routerCalls: RouterCallRecord[] = [];
  let responder: RouterResponder = () => defaultCfRouterResponse();

  hostAState.remoteProjects = [{ id: "t3-proj-a", title: "AppA", workspaceRoot: "~/www/app-a" }];
  const fetchA = createMockT3Fetch(hostAState);
  const routerFetch: typeof fetch = async (input, init) => {
    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    if (url.origin === HOST_A_ORIGIN) return fetchA(input, init);
    if (req.url.startsWith(ROUTER_CF_BASE) || req.url.startsWith(ROUTER_OPENAI_BASE)) {
      const parsedBody = JSON.parse(await req.clone().text()) as RouterCallRecord["body"];
      routerCalls.push({
        url: req.url,
        auth: req.headers.get("Authorization"),
        body: parsedBody,
      });
      return await responder(req.url, parsedBody);
    }
    return new Response("Unknown origin", { status: 404 });
  };

  return {
    app: createApp({ t3Fetch: routerFetch }),
    routerCalls,
    setResponder: (next: RouterResponder) => {
      responder = next;
    },
    resetResponder: () => {
      responder = () => defaultCfRouterResponse();
    },
  };
}

export function requireFirstRouterCall(routerCalls: RouterCallRecord[]): RouterCallRecord {
  const first = routerCalls[0];
  if (!first) {
    throw new Error("Expected at least one router call");
  }
  return first;
}

export async function setupRouterOrgAndHosts(
  requests: Pick<MultiRequests, "multiRequest" | "authorizeHost">,
): Promise<{
  hostA: T3HostConnectionStatus;
  viewerAuth: string;
  editorAuth: string;
  outsiderAuth: string;
}> {
  const { multiRequest, authorizeHost } = requests;
  await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
  const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
  const hostA = hosts[0];
  if (!hostA) {
    throw new Error("Expected connected host A");
  }

  const viewerAuth = await createOrgMemberToken("viewer", false);
  const editorAuth = await createOrgMemberToken("editor", false);
  const outsiderAuth = await createOutsiderOwnerToken();

  // 1. Configure custom run levels for the organisation: fast -> balanced -> deep
  const putLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levels: [
        { key: "fast", label: "Fast", description: "Quick isolated edits", order: 0 },
        { key: "balanced", label: "Balanced", description: "Standard feature work", order: 1 },
        { key: "deep", label: "Deep", description: "Architectural and security work", order: 2 },
      ],
      models: [
        {
          levelKey: "fast",
          providerInstanceId: "prov-codex",
          model: "gpt-6-sol",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
        {
          levelKey: "balanced",
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "medium" }],
        },
        {
          levelKey: "deep",
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "high" }],
        },
      ],
      replacementKeys: {
        cheap: "fast",
        standard: "balanced",
        strong: "deep",
      },
    }),
  });
  expect(putLevelsRes.status).toBe(200);
  return { hostA, viewerAuth, editorAuth, outsiderAuth };
}

export async function verifyRouterSettingsCrudAndSecurity(input: {
  multiRequest: MultiRequests["multiRequest"];
  viewerAuth: string;
  editorAuth: string;
  outsiderAuth: string;
  routerCalls: RouterCallRecord[];
  setResponder: (next: RouterResponder) => void;
  resetResponder: () => void;
}): Promise<void> {
  const { multiRequest, viewerAuth, editorAuth, outsiderAuth, routerCalls, setResponder, resetResponder } = input;

  // 2. Permissions on /api/orgs/:id/ai-router: owners only (viewer & editor get 403, outsider gets 404)
  for (const Authorization of [viewerAuth, editorAuth]) {
    expect((await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, { headers: { Authorization } })).status).toBe(403);
    expect(
      (
        await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
          method: "PUT",
          headers: { Authorization, "Content-Type": "application/json" },
          body: JSON.stringify({
            baseUrl: ROUTER_CF_BASE,
            model: "@cf/cloudflare/clef",
            apiToken: ROUTER_SECRET_TOKEN,
            enabled: true,
          }),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router/test`, {
          method: "POST",
          headers: { Authorization, "Content-Type": "application/json" },
          body: JSON.stringify({}),
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
          method: "DELETE",
          headers: { Authorization },
        })
      ).status,
    ).toBe(403);
  }
  expect(
    (await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, { headers: { Authorization: outsiderAuth } })).status,
  ).toBe(404);

  // 3. Initial GET returns unconfigured / not set
  const initialGetRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`);
  expect(initialGetRes.status).toBe(200);
  expect(await initialGetRes.json()).toEqual({
    orgId: DEFAULT_ORGANISATION_ID,
    baseUrl: "",
    model: "",
    apiStyle: "cloudflare-run",
    hasToken: false,
    tokenStatus: "not set",
    enabled: false,
    configured: false,
  });

  // 4. Rejects non-https and private/loopback baseUrl on PUT and POST /test
  for (const badUrl of [
    "http://api.cloudflare.com/client/v4/accounts/123/ai/run",
    "https://127.0.0.1/ai/run",
    "https://localhost:8787/ai/run",
    "https://10.0.0.1/ai/run",
    "https://192.168.1.1/ai/run",
    "https://router.internal/ai/run",
  ]) {
    const badPut = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: badUrl,
        model: "@cf/cloudflare/clef",
        apiToken: ROUTER_SECRET_TOKEN,
        enabled: true,
      }),
    });
    expect(badPut.status).toBe(400);
  }

  // 5. PUT valid settings encrypts token in D1 and never returns plaintext token
  const putRouterRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      baseUrl: ROUTER_CF_BASE,
      model: "@cf/cloudflare/clef",
      apiToken: ROUTER_SECRET_TOKEN,
      apiStyle: "cloudflare-run",
      enabled: true,
    }),
  });
  expect(putRouterRes.status).toBe(200);
  const putRouterText = await putRouterRes.text();
  expect(putRouterText).not.toContain(ROUTER_SECRET_TOKEN);
  const putRouterBody = JSON.parse(putRouterText) as Record<string, unknown>;
  expect(putRouterBody).toMatchObject({
    orgId: DEFAULT_ORGANISATION_ID,
    baseUrl: ROUTER_CF_BASE,
    model: "@cf/cloudflare/clef",
    apiStyle: "cloudflare-run",
    hasToken: true,
    tokenStatus: "set",
    tokenLast4: "9876",
    enabled: true,
    configured: true,
  });
  expect(putRouterBody).not.toHaveProperty("apiToken");
  expect(putRouterBody).not.toHaveProperty("encryptedApiToken");

  // Verify D1 record is AES-GCM encrypted and isolated from other organisations
  const rawRecord = await new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID).getAiRouterSettingsRecord();
  if (!rawRecord?.encryptedApiToken || !rawRecord.tokenIv) {
    throw new Error("Expected encrypted AI router token record in D1");
  }
  expect(rawRecord.encryptedApiToken).not.toContain(ROUTER_SECRET_TOKEN);
  expect(
    await decryptT3Token(
      { ciphertext: rawRecord.encryptedApiToken, iv: rawRecord.tokenIv },
      TEST_T3_ENCRYPTION_KEY,
    ),
  ).toBe(ROUTER_SECRET_TOKEN);
  expect(
    await new T3D1Store(env.DB, "01a10000-0000-7000-8000-000000000099").getAiRouterSettings(),
  ).toBeUndefined();

  // 6. POST /api/orgs/:id/ai-router/test sends a tiny request using stored encrypted token
  routerCalls.length = 0;
  const testOkRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(testOkRes.status).toBe(200);
  const testOkBody = await testOkRes.json<{ ok: boolean; status: number; suggestion: { level: string } }>();
  expect(testOkBody.ok).toBe(true);
  expect(testOkBody.suggestion.level).toBe("fast");
  expect(routerCalls).toHaveLength(1);
  const firstCall = requireFirstRouterCall(routerCalls);
  expect(firstCall.url).toBe(`${ROUTER_CF_BASE}/@cf/cloudflare/clef`);
  expect(firstCall.auth).toBe(`Bearer ${ROUTER_SECRET_TOKEN}`);

  // If upstream fails and echoes token in error text, test endpoint redacts it
  setResponder(() => new Response(`Upstream error for token ${ROUTER_SECRET_TOKEN}`, { status: 502 }));
  const testFailRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/ai-router/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  expect(testFailRes.status).toBe(200);
  const testFailText = await testFailRes.text();
  expect(testFailText).not.toContain(ROUTER_SECRET_TOKEN);
  expect(JSON.parse(testFailText)).toMatchObject({ ok: false, status: 502 });

  resetResponder();
}
