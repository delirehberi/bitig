import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { AgentRun, Project, T3HostConnectionStatus, Task } from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { expect } from "vitest";
import type { MockT3ServerState } from "./mock-state";
import type { createMultiHostRequests } from "./multi-host";
import { HOST_A_MCP_URL } from "./multi-host";

type MultiRequests = ReturnType<typeof createMultiHostRequests>;

export interface FourChildrenFixture {
  umbrella: Task;
  umbRun: AgentRun;
  child1: Task;
  child2: Task;
  child3: Task;
  child4: Task;
}

async function createOrderedProfiledChild(
  multiRequest: MultiRequests["multiRequest"],
  input: {
    projectId: string;
    parentId: string;
    title: string;
    order: number;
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
        order: input.order,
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

export async function setupFourChildrenFixture(
  hostAState: MockT3ServerState,
  requests: MultiRequests,
): Promise<FourChildrenFixture> {
  const { multiRequest, authorizeHost, multiMcpCall } = requests;
  hostAState.remoteProjects = [{ id: "t3-proj-e2e", title: "BitigE2E", workspaceRoot: "~/www/bitig-e2e" }];
  await authorizeHost({ mcpUrl: HOST_A_MCP_URL, label: "Host A", kind: "user" });
  const { hosts } = await (await multiRequest("/api/t3/hosts")).json<{ hosts: T3HostConnectionStatus[] }>();
  const hostA = hosts[0];
  if (!hostA) {
    throw new Error("Expected connected host A");
  }

  const putLevelsRes = await multiRequest(`/api/orgs/${DEFAULT_ORGANISATION_ID}/run-levels`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      levels: [
        { key: "cheap", label: "Cheap", description: "Fast isolated tasks", order: 0 },
        { key: "standard", label: "Standard", description: "Scoped feature work", order: 1 },
        { key: "strong", label: "Strong", description: "Complex architectural changes", order: 2 },
      ],
      models: [
        {
          levelKey: "cheap",
          hostId: hostA.id,
          providerInstanceId: "prov-codex",
          model: "gpt-6-sol",
          options: [{ id: "reasoningEffort", value: "low" }],
        },
        {
          levelKey: "standard",
          hostId: hostA.id,
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "medium" }],
        },
        {
          levelKey: "strong",
          hostId: hostA.id,
          providerInstanceId: "prov-claude",
          model: "claude-opus-4-7",
          options: [{ id: "effort", value: "high" }],
        },
      ],
    }),
  });
  expect(putLevelsRes.status).toBe(200);

  const proj = await (
    await multiRequest("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "E2E Umbrella",
        key: "E2E",
        hostId: hostA.id,
        workspaceRoot: "~/www/bitig-e2e",
      }),
    })
  ).json<Project>();

  await multiRequest(`/api/projects/${proj.id}/run-settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      maxParallelChildren: 3,
      serialPaths: ["packages/storage-d1/migrations/**"],
      defaultRunLevel: "standard",
    }),
  });

  const umbrella = await (
    await multiRequest("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: proj.id,
        title: "Orchestrate 4-child delivery (umbrella)",
        order: 1,
      }),
    })
  ).json<Task>();

  const child1 = await createOrderedProfiledChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child 1: Core schema helpers",
    order: 10,
    profile: {
      level: "cheap",
      effort: "low",
      touches: ["packages/core/src/**"],
      parallelSafe: true,
      reason: "Isolated core helper",
    },
  });
  const child2 = await createOrderedProfiledChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child 2: Dashboard orchestration card",
    order: 20,
    profile: {
      level: "strong",
      effort: "high",
      touches: ["apps/web/src/**"],
      parallelSafe: true,
      reason: "Complex UI orchestration state",
    },
  });
  const child3 = await createOrderedProfiledChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child 3: Core storage contract updates",
    order: 30,
    profile: {
      level: "standard",
      effort: "medium",
      touches: ["packages/core/**"],
      parallelSafe: true,
      reason: "Overlaps packages/core/src/** with Child 1",
    },
  });
  const child4 = await createOrderedProfiledChild(multiRequest, {
    projectId: proj.id,
    parentId: umbrella.id,
    title: "Child 4: Worker route wiring",
    order: 40,
    dependsOn: [child3.id],
    profile: {
      level: "cheap",
      effort: "low",
      touches: ["apps/worker/src/**"],
      parallelSafe: true,
      reason: "Depends on Child 3 contract updates",
    },
  });

  hostAState.launchThreadIds = ["thread-e2e-umb"];
  const startUmbRes = await multiRequest(`/api/tasks/${umbrella.id}/t3-run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceStrategy: "worktree" }),
  });
  expect(startUmbRes.status).toBe(201);
  const umbRun = (await startUmbRes.json<{ run: AgentRun }>()).run;

  const umbMeta = await multiMcpCall("report_t3_git_metadata", {
    taskId: "E2E-1",
    runId: umbRun.id,
    threadId: "thread-e2e-umb",
    metadata: {
      branch: "bitig/E2E-1",
      headSha: "1000000000000000000000000000000000000001",
      worktreePath: "/tmp/worktrees/e2e-1",
      dirty: false,
    },
  });
  expect(umbMeta.isError).toBeFalsy();

  return { umbrella, umbRun, child1, child2, child3, child4 };
}

export async function completeChildWithReport(
  multiMcpCall: MultiRequests["multiMcpCall"],
  input: {
    taskId: string;
    code: string;
    threadId: string;
    branch: string;
    headSha: string;
    changedPaths: string[];
    diffStat: { filesChanged: number; insertions: number; deletions: number };
    commentBody: string;
    author: string;
  },
): Promise<void> {
  const store = new T3D1Store(env.DB, DEFAULT_ORGANISATION_ID);
  const run = await store.getAgentRunByTaskId(input.taskId);
  if (!run) {
    throw new Error(`Expected AgentRun for ${input.code}`);
  }
  await multiMcpCall("report_t3_git_metadata", {
    taskId: input.code,
    runId: run.id,
    threadId: input.threadId,
    metadata: {
      branch: input.branch,
      headSha: input.headSha,
      changedPaths: input.changedPaths,
      diffStat: input.diffStat,
    },
  });
  await multiMcpCall("add_comment", {
    taskId: input.code,
    body: input.commentBody,
    author: input.author,
  });
  expect((await multiMcpCall("complete_task", { id: input.code })).isError).toBeFalsy();
}

export async function recordMergeAndUpdateUmbrella(
  multiMcpCall: MultiRequests["multiMcpCall"],
  input: {
    merges: { childTaskId: string; mergedSha: string }[];
    umbRunId?: string;
    newUmbrellaHeadSha?: string;
  },
): Promise<void> {
  for (const merge of input.merges) {
    const res = await multiMcpCall("report_child_merge", {
      parentTaskId: "E2E-1",
      childTaskId: merge.childTaskId,
      mergedSha: merge.mergedSha,
    });
    expect(res.isError).toBeFalsy();
  }
  if (input.umbRunId && input.newUmbrellaHeadSha) {
    const metaRes = await multiMcpCall("report_t3_git_metadata", {
      taskId: "E2E-1",
      runId: input.umbRunId,
      threadId: "thread-e2e-umb",
      metadata: {
        branch: "bitig/E2E-1",
        headSha: input.newUmbrellaHeadSha,
        worktreePath: "/tmp/worktrees/e2e-1",
        dirty: false,
      },
    });
    expect(metaRes.isError).toBeFalsy();
  }
}
