import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { Project, T3HostConnectionStatus } from "@bitig/core";
import { expect } from "vitest";
import type { MockT3ServerState } from "./mock-state";
import type {
  createMultiHostRequests} from "./multi-host";
import {
  HOST_A_MCP_URL,
  HOST_B_MCP_URL,
  createOrgMemberToken,
  createOutsiderOwnerToken,
} from "./multi-host";

type MultiRequests = ReturnType<typeof createMultiHostRequests>;

export interface RunLevelsFixture {
  hostA: T3HostConnectionStatus;
  hostB: T3HostConnectionStatus;
  viewerAuth: string;
  editorAuth: string;
  outsiderAuth: string;
  projA: Project;
  projB: Project;
}

export function buildLowMedHighLevelsPayload(hostAId: string) {
  return {
    levels: [
      { key: "low", label: "Low", description: "Small edits", order: 0 },
      { key: "med", label: "Medium", description: "Standard features", order: 1 },
      { key: "high", label: "High", description: "Complex architecture", order: 2 },
    ],
    models: [
      {
        levelKey: "low",
        hostId: hostAId,
        providerInstanceId: "prov-codex",
        model: "gpt-6-sol",
        options: [{ id: "reasoningEffort", value: "low" }],
      },
      {
        levelKey: "med",
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "medium" }],
      },
      {
        levelKey: "high",
        hostId: hostAId,
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "high" }],
      },
    ],
  };
}

export async function setupRunLevelsAndProjects(
  states: { hostAState: MockT3ServerState; hostBState: MockT3ServerState },
  requests: MultiRequests,
): Promise<RunLevelsFixture> {
  const { hostAState, hostBState } = states;
  const { multiRequest, authorizeHost, multiMcpCall } = requests;

  hostAState.remoteProjects = [{ id: "t3-proj-a", title: "AppA", workspaceRoot: "~/www/app-a" }];
  hostBState.remoteProjects = [{ id: "t3-proj-b", title: "AppB", workspaceRoot: "/var/www/app-b" }];
  await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
  await authorizeHost({ mcpUrl: HOST_B_MCP_URL, label: "Host B", kind: "container" });
  const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
  const hostA = hosts.find((h) => h.mcpUrl === HOST_A_MCP_URL);
  const hostB = hosts.find((h) => h.mcpUrl === HOST_B_MCP_URL);
  if (!hostA || !hostB) {
    throw new Error("Expected both Host A and Host B to be connected");
  }

  const viewerAuth = await createOrgMemberToken("viewer", false);
  const editorAuth = await createOrgMemberToken("editor", false);
  const outsiderAuth = await createOutsiderOwnerToken();

  // 1. GET /api/orgs/:id/run-levels seeds default levels (cheap, standard, strong) and allows members to read
  const getLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    headers: { Authorization: viewerAuth },
  });
  expect(getLevelsRes.status).toBe(200);
  const initialLevels = await getLevelsRes.json<{
    levels: { key: string; label: string; description: string; order: number }[];
    models: unknown[];
  }>();
  expect(initialLevels.levels.map((l) => l.key)).toEqual(["cheap", "standard", "strong"]);
  expect(initialLevels.models).toEqual([]);

  // Non-owners (viewer, editor) cannot PUT /api/orgs/:id/run-levels (403); outsiders get 404
  for (const Authorization of [viewerAuth, editorAuth]) {
    const putForbidden = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
      method: "PUT",
      headers: { Authorization, "Content-Type": "application/json" },
      body: JSON.stringify({ levels: initialLevels.levels, models: [] }),
    });
    expect(putForbidden.status).toBe(403);
  }
  const outsiderLevelsGet = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    headers: { Authorization: outsiderAuth },
  });
  expect(outsiderLevelsGet.status).toBe(404);
  const outsiderLevelsPut = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { Authorization: outsiderAuth, "Content-Type": "application/json" },
    body: JSON.stringify({ levels: initialLevels.levels, models: [] }),
  });
  expect(outsiderLevelsPut.status).toBe(404);

  // 2. PUT /api/orgs/:id/run-levels validates models and options against orchestrator_capabilities
  const invalidModelRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levels: initialLevels.levels,
      models: [
        {
          levelKey: "cheap",
          hostId: hostA.id,
          providerInstanceId: "prov-claude",
          model: "non-existent-model",
        },
      ],
    }),
  });
  expect(invalidModelRes.status).toBe(400);
  expect((await invalidModelRes.json<{ message: string }>()).message).toContain(
    "not available in orchestrator_capabilities",
  );

  const invalidOptionRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levels: initialLevels.levels,
      models: [
        {
          levelKey: "cheap",
          hostId: hostA.id,
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "extreme" }],
        },
      ],
    }),
  });
  expect(invalidOptionRes.status).toBe(400);
  expect((await invalidOptionRes.json<{ message: string }>()).message).toContain(
    'Option value "effort=extreme" is not supported',
  );

  // Save valid levels and model mappings
  const validLevelsPut = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(buildLowMedHighLevelsPayload(hostA.id)),
  });
  expect(validLevelsPut.status).toBe(200);
  const savedLevelsBody = await validLevelsPut.json<{
    levels: { key: string }[];
    models: { levelKey: string; hostId?: string; model: string }[];
  }>();
  expect(savedLevelsBody.levels.map((l) => l.key)).toEqual(["low", "med", "high"]);
  expect(savedLevelsBody.models).toHaveLength(3);

  // MCP list_run_levels returns the organisation's levels and descriptions
  const mcpLevels = await multiMcpCall("list_run_levels", {});
  expect(mcpLevels.isError).toBeFalsy();
  expect(JSON.parse(mcpLevels.text)).toEqual([
    { key: "low", label: "Low", description: "Small edits", order: 0 },
    {
      key: "med",
      label: "Medium",
      description: "Standard features",
      order: 1,
      selection: {
        providerInstanceId: "prov-claude",
        model: "claude-opus-4-7",
        options: [{ id: "effort", value: "medium" }],
      },
    },
    { key: "high", label: "High", description: "Complex architecture", order: 2 },
  ]);

  // 3. Create projects on Host A and Host B and configure project run settings
  const projA = await (
    await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "App A", key: "APA" }),
    })
  ).json<Project>();
  await multiRequest(`/api/t3/mappings/${projA.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hostId: hostA.id, t3ProjectId: "t3-proj-a", t3ProjectTitle: "AppA" }),
  });

  const projB = await (
    await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "App B", key: "APB" }),
    })
  ).json<Project>();
  await multiRequest(`/api/t3/mappings/${projB.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ hostId: hostB.id, t3ProjectId: "t3-proj-b", t3ProjectTitle: "AppB" }),
  });

  expect(
    (
      await multiRequest(`/api/projects/${projA.id}/run-settings`, {
        method: "PUT",
        headers: { Authorization: viewerAuth, "Content-Type": "application/json" },
        body: JSON.stringify({ defaultRunLevel: "med" }),
      })
    ).status,
  ).toBe(403);
  expect(
    (
      await multiRequest(`/api/projects/${projA.id}/run-settings`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ defaultRunLevel: "unknown-level" }),
      })
    ).status,
  ).toBe(400);

  const putProjSettings = await multiRequest(`/api/projects/${projA.id}/run-settings`, {
    method: "PUT",
    headers: { Authorization: editorAuth, "Content-Type": "application/json" },
    body: JSON.stringify({
      defaultRunLevel: "med",
      serialPaths: ["packages/storage-d1/migrations/**"],
      maxParallelChildren: 4,
    }),
  });
  expect(putProjSettings.status).toBe(200);
  expect(await putProjSettings.json()).toMatchObject({
    projectId: projA.id,
    defaultRunLevel: "med",
    serialPaths: ["packages/storage-d1/migrations/**"],
    maxParallelChildren: 4,
  });

  return { hostA, hostB, viewerAuth, editorAuth, outsiderAuth, projA, projB };
}
