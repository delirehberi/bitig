import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import type { AgentRun, Project, Task } from "@bitig/core";
import { D1Storage } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { expect } from "vitest";
import { parseConfig } from "../../../src/config";
import type { AppEnv } from "../../../src/index";
import { mcpRouter } from "../../../src/routes/mcp";
import { BASE_URL } from "./constants";
import type { T3TestContext } from "./context";
import { createMockT3Fetch } from "./mock-server";
import type { MockT3ServerState } from "./mock-state";

export type ChildBatchesMcpCall = (
  name: string,
  args: Record<string, unknown>,
) => Promise<{ isError?: boolean; text: string }>;

export interface ChildBatchesFixture {
  project: Project;
  umbrella: Task;
  childA: Task;
  childOverlap: Task;
  childB: Task;
  childC: Task;
  childSerial: Task;
  callMcpTool: ChildBatchesMcpCall;
}

export function createChildBatchesMcpCaller(mockState: MockT3ServerState): ChildBatchesMcpCall {
  const mcpApp = new Hono<AppEnv>();
  const config = parseConfig(env);
  mcpApp.use("*", async (c, next) => {
    c.set("config", config);
    c.set("orgId", DEFAULT_ORGANISATION_ID);
    c.set("orgRole", "owner");
    c.set("storage", new D1Storage({ db: env.DB, orgId: DEFAULT_ORGANISATION_ID }));
    c.set("t3Fetch", createMockT3Fetch(mockState));
    await next();
  });
  mcpApp.route("/mcp", mcpRouter);

  return async function callMcpTool(name: string, args: Record<string, unknown>) {
    const res = await mcpApp.request(
      `${BASE_URL}/mcp`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "X-Bitig-Agent": "claude-umbrella",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: args },
        }),
      },
      env,
    );
    expect(res.status).toBe(200);
    const raw = await res.text();
    const dataLine = raw.split("\n").find((line) => line.startsWith("data: "));
    const payload = JSON.parse(dataLine ? dataLine.slice(6) : raw) as {
      result?: { isError?: boolean; content?: { text?: string }[] };
    };
    const result = payload.result;
    const text = result?.content?.[0]?.text ?? "";
    return result?.isError ? { isError: true, text } : { text };
  };
}

async function createProfiledChild(
  request: T3TestContext["request"],
  input: {
    projectId: string;
    parentId: string;
    title: string;
    touches?: string[];
    reason?: string;
  },
): Promise<Task> {
  const task = await (
    await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        projectId: input.projectId,
        title: input.title,
        parentId: input.parentId,
      }),
    })
  ).json<Task>();
  if (input.touches) {
    await request(`/api/tasks/${task.id}/run-profile`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        touches: input.touches,
        parallelSafe: true,
        reason: input.reason,
      }),
    });
  }
  return task;
}

export async function setupChildBatchesFixture(
  ctx: Pick<T3TestContext, "mockState" | "request" | "connectT3Host">,
): Promise<ChildBatchesFixture> {
  const { mockState, request, connectT3Host } = ctx;
  await connectT3Host();
  const project = await (
    await request("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Bitig", key: "BIT" }),
    })
  ).json<Project>();
  await request(`/api/t3/mappings/${project.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "bitig" }),
  });

  const putSettingsRes = await request(`/api/projects/${project.id}/run-settings`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      maxParallelChildren: 2,
      serialPaths: ["packages/storage-d1/migrations/**"],
    }),
  });
  expect(putSettingsRes.status).toBe(200);

  const callMcpTool = createChildBatchesMcpCaller(mockState);
  const umbrella = await (
    await request("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId: project.id, title: "Parallel Umbrella" }),
    })
  ).json<Task>();

  const childA = await createProfiledChild(request, {
    projectId: project.id,
    parentId: umbrella.id,
    title: "Child A (core)",
    touches: ["packages/core/**"],
    reason: "Core domain changes",
  });
  const childOverlap = await createProfiledChild(request, {
    projectId: project.id,
    parentId: umbrella.id,
    title: "Child Overlap (core/src)",
    touches: ["packages/core/src/**"],
    reason: "Overlaps with Child A",
  });
  const childB = await createProfiledChild(request, {
    projectId: project.id,
    parentId: umbrella.id,
    title: "Child B (mcp-tools)",
    touches: ["packages/mcp-tools/**"],
    reason: "MCP tool changes",
  });
  const childC = await createProfiledChild(request, {
    projectId: project.id,
    parentId: umbrella.id,
    title: "Child C (web)",
    touches: ["apps/web/**"],
    reason: "Web UI changes",
  });
  const childSerial = await createProfiledChild(request, {
    projectId: project.id,
    parentId: umbrella.id,
    title: "Child Serial (migrations)",
    touches: ["packages/storage-d1/migrations/0009.sql"],
    reason: "D1 migration",
  });
  await createProfiledChild(request, {
    projectId: project.id,
    parentId: umbrella.id,
    title: "Child Unprofiled",
  });

  mockState.launchThreadIds = ["thread-umbrella"];
  const startUmbrellaRes = await request(`/api/tasks/${umbrella.id}/t3-run`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ workspaceStrategy: "worktree" }),
  });
  expect(startUmbrellaRes.status).toBe(201);
  const startedUmbrella = await startUmbrellaRes.json<{ run: AgentRun }>();
  await callMcpTool("report_t3_git_metadata", {
    taskId: "BIT-1",
    runId: startedUmbrella.run.id,
    threadId: "thread-umbrella",
    metadata: {
      branch: "bitig/BIT-1",
      headSha: "0000000000000000000000000000000000000001",
      worktreePath: "/tmp/worktrees/bit-1",
      dirty: false,
    },
  });

  return { project, umbrella, childA, childOverlap, childB, childC, childSerial, callMcpTool };
}
