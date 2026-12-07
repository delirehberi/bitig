import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { Project, T3HostConnectionStatus, Task } from "@bitig/core";
import { expect } from "vitest";
import type { MockT3ServerState } from "./mock-state";
import type { createMultiHostRequests } from "./multi-host";
import { HOST_A_MCP_URL, createOrgMemberToken, createOutsiderOwnerToken } from "./multi-host";

type MultiRequests = ReturnType<typeof createMultiHostRequests>;

export interface UmbrellaStatusFixture {
  viewerAuth: string;
  editorAuth: string;
  outsiderAuth: string;
  umbrella: Task;
  childA: Task;
  childOverlap: Task;
  childB: Task;
  childCap: Task;
  childBlocked: Task;
}

async function createProfiledUmbrellaChild(
  multiRequest: MultiRequests["multiRequest"],
  input: {
    projectId: string;
    parentId: string;
    title: string;
    dependsOn?: string[];
    profile: Record<string, unknown>;
  },
): Promise<Task> {
  const task = await (
    await multiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: input.projectId,
        title: input.title,
        parentId: input.parentId,
        ...(input.dependsOn ? { dependsOn: input.dependsOn } : {}),
      }),
    })
  ).json<Task>();
  await multiRequest(`/api/tasks/${task.id}/run-profile`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input.profile),
  });
  return task;
}

export async function setupUmbrellaStatusFixture(
  hostAState: MockT3ServerState,
  requests: Pick<MultiRequests, "multiRequest" | "authorizeHost">,
): Promise<UmbrellaStatusFixture> {
  const { multiRequest, authorizeHost } = requests;
  hostAState.remoteProjects = [{ id: "t3-proj-umb", title: "BitigUmb", workspaceRoot: "~/www/bitig-umb" }];
  await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
  const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
  const hostA = hosts[0];
  if (!hostA) {
    throw new Error("Expected connected host A");
  }

  const viewerAuth = await createOrgMemberToken("viewer", false);
  const editorAuth = await createOrgMemberToken("editor", false);
  const outsiderAuth = await createOutsiderOwnerToken();

  const putLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levels: [
        { key: "fast", label: "Fast", description: "Quick isolated edits", order: 0 },
        { key: "balanced", label: "Balanced", description: "Standard feature work", order: 1 },
        { key: "deep", label: "Deep", description: "Architectural work", order: 2 },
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

  const proj = await (
    await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Umbrella Web",
        key: "UMB",
        hostId: hostA.id,
        workspaceRoot: "~/www/bitig-umb",
      }),
    })
  ).json<Project>();

  const putSettingsRes = await multiRequest(`/api/projects/${proj.id}/run-settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      maxParallelChildren: 2,
      serialPaths: ["packages/storage-d1/migrations/**"],
      defaultRunLevel: "balanced",
    }),
  });
  expect(putSettingsRes.status).toBe(200);

  const umbrella = await (
    await multiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: proj.id,
        title: "Umbrella Orchestration (umbrella)",
      }),
    })
  ).json<Task>();

  const childA = await createProfiledUmbrellaChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child A (core)",
    profile: {
      level: "fast",
      effort: "low",
      touches: ["packages/core/**"],
      parallelSafe: true,
      reason: "Core domain changes",
    },
  });
  const childOverlap = await createProfiledUmbrellaChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child Overlap (core/src)",
    profile: {
      level: "balanced",
      touches: ["packages/core/src/**"],
      parallelSafe: true,
      reason: "Overlaps Child A",
    },
  });
  const childB = await createProfiledUmbrellaChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child B (web)",
    profile: {
      level: "deep",
      effort: "high",
      touches: ["apps/web/**"],
      parallelSafe: true,
      reason: "Web UI changes",
    },
  });
  const childCap = await createProfiledUmbrellaChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child Cap (mcp-tools)",
    profile: {
      level: "balanced",
      touches: ["packages/mcp-tools/**"],
      parallelSafe: true,
      reason: "MCP tools",
    },
  });
  const childBlocked = await createProfiledUmbrellaChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child Blocked (cli)",
    dependsOn: [childA.id],
    profile: {
      level: "fast",
      touches: ["apps/cli/**"],
      parallelSafe: true,
      reason: "CLI changes",
    },
  });

  return { viewerAuth, editorAuth, outsiderAuth, umbrella, childA, childOverlap, childB, childCap, childBlocked };
}
