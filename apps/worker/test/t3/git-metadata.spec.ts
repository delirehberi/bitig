import { InMemoryStorage, defaultIdGenerator } from "@bitig/core";
import type { Project, T3TaskRunLiveResponse, Task } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { env } from "cloudflare:workers";
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { parseConfig } from "../../src/config";
import type { AppEnv } from "../../src/index";
import { mcpRouter } from "../../src/routes/mcp";
import { parseThreadGitMetadata, parseWorktreeCurrentBranch } from "../../src/t3/client";
import { reportTaskT3GitMetadata } from "../../src/t3/service";
import { TEST_MCP_AUTH_HEADER, TEST_T3_ENCRYPTION_KEY } from "../constants";
import { BASE_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: git metadata reports", () => {
  let mockState: MockT3ServerState;
  let app: T3TestContext["app"];
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, app, request, connectT3Host } = await createT3TestContext());
  });

  it("refuses Git metadata reports from a viewer before writing the run store", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Viewer" });
    const task = await storage.saveTask({ projectId: project.id, title: "Viewer run" });
    const viewerApp = new Hono<AppEnv>();
    viewerApp.use("*", async (c, next) => {
      c.set("storage", storage);
      c.set("orgRole", "viewer");
      c.set("config", parseConfig(env));
      await next();
    });
    viewerApp.route("/mcp", mcpRouter);
    const response = await viewerApp.request(
      `${BASE_URL}/mcp`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "report_t3_git_metadata",
            arguments: {
              taskId: task.id,
              runId: defaultIdGenerator(),
              threadId: "thread-1",
              metadata: { branch: "forbidden" },
            },
          },
        }),
      },
      env,
    );
    expect(await response.text()).toContain("editor role required");
    expect(await new T3D1Store(env.DB).getAgentRunByTaskId(task.id)).toBeUndefined();
  });

  it("parses documented host metadata and current worktree branch without treating invalid or missing values as empty", () => {
    const url = "https://github.com/example/repo/pull/1";
    expect(parseThreadGitMetadata(null)).toEqual({});
    expect(parseThreadGitMetadata({})).toEqual({});
    expect(parseThreadGitMetadata({ branch: null, pullRequests: [] })).toEqual({ branch: null, pullRequestUrls: [] });
    expect(parseThreadGitMetadata({ branch: "feature", pullRequests: [{ url }, { url }] })).toEqual({
      branch: "feature",
      pullRequestUrls: [url],
    });
    expect(parseThreadGitMetadata({ linkedPullRequest: { url } })).toEqual({ pullRequestUrls: [url] });
    expect(parseThreadGitMetadata({ branch: 2, pullRequests: [{ url: "javascript:alert(1)" }] })).toEqual({});
    expect(parseThreadGitMetadata({ pullRequests: [null] })).toEqual({});
    expect(parseThreadGitMetadata({ pullRequests: null, linkedPullRequest: null })).toEqual({});
    expect(parseWorktreeCurrentBranch(null)).toBeUndefined();
    expect(
      parseWorktreeCurrentBranch({
        refs: [
          { name: "origin/master", current: true, isRemote: true },
          { name: "master", current: true, isRemote: false },
        ],
      }),
    ).toBe("master");
    expect(
      parseWorktreeCurrentBranch({ refs: [{ name: "feature", current: false, isRemote: false }] }),
    ).toBeUndefined();
  });

  interface McpReportResult {
    result?: { isError?: boolean; content?: { type: string; text: string }[] };
    error?: unknown;
  }

  type ReportFn = (overrides?: Record<string, unknown>) => Promise<McpReportResult>;

  function getReportText(res: McpReportResult): string | undefined {
    return res.result?.content?.[0]?.text;
  }

  async function assertGitMetadataDiagnostics(
    report: ReportFn,
    request: T3TestContext["request"],
    projectId: string,
  ): Promise<void> {
    const missingBoth = await report({ runId: undefined, threadId: undefined });
    expect(missingBoth.result?.isError).toBe(true);
    expect(getReportText(missingBoth)).toContain("Pass at least one of runId");

    const staleThreadWithMatchingRun = await report({ threadId: "stale" });
    expect(staleThreadWithMatchingRun.result?.isError).toBe(true);
    expect(getReportText(staleThreadWithMatchingRun)).toContain(
      'threadId: threadId "stale" does not match this task\'s T3 thread',
    );
    expect(getReportText(staleThreadWithMatchingRun)).toContain("Omit threadId when passing runId");

    const staleRun = await report({ runId: defaultIdGenerator(), threadId: undefined });
    expect(staleRun.result?.isError).toBe(true);
    expect(getReportText(staleRun)).toContain("does not match the current run for this task");

    const staleThreadOnly = await report({ runId: undefined, threadId: "stale" });
    expect(staleThreadOnly.result?.isError).toBe(true);
    expect(getReportText(staleThreadOnly)).toContain('threadId: threadId "stale" does not match the current T3 thread');

    expect((await report({ taskId: defaultIdGenerator() })).result?.isError).toBe(true);

    const noRunTask = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, title: "Task without run" }),
      })
    ).json<Task>();
    const noRunReport = await report({ taskId: noRunTask.id, threadId: undefined });
    expect(noRunReport.result?.isError).toBe(true);
    expect(getReportText(noRunReport)).toContain("taskId: This task has no recorded T3 run");
  }

  async function assertLiveGitMetadataRefresh(opts: {
    request: T3TestContext["request"];
    mockState: MockT3ServerState;
    store: T3D1Store;
    taskId: string;
    metadata: Record<string, unknown>;
  }): Promise<void> {
    const { request, mockState, store, taskId, metadata } = opts;
    mockState.gitMetadata = { branch: "renamed", pullRequests: [{ url: "https://github.com/example/repo/pull/2" }] };
    const live = await (await request(`/api/tasks/${taskId}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(live.run).toMatchObject({
      ...metadata,
      branch: "renamed",
      pullRequestUrls: ["https://github.com/example/repo/pull/2"],
      state: "working",
    });
    expect(await store.getAgentRunByTaskId(taskId)).toEqual(live.run);

    mockState.gitMetadata = { branch: null, pullRequests: [] };
    mockState.worktreeRefs = [{ name: "master", current: true, isRemote: false }];
    const rootBranchLive = await (await request(`/api/tasks/${taskId}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(rootBranchLive.run?.branch).toBe("master");
    expect(rootBranchLive.run?.pullRequestUrls).toEqual([]);

    mockState.worktreeRefs = [];
    mockState.gitMetadata = {};
    const missing = await (await request(`/api/tasks/${taskId}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(missing.run).toEqual(rootBranchLive.run);

    mockState.gitMetadata = { branch: null, pullRequests: [] };
    const cleared = await (await request(`/api/tasks/${taskId}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(cleared.run?.branch).toBeUndefined();
    expect(cleared.run?.pullRequestUrls).toEqual([]);

    mockState.failMcpConnection = true;
    const offline = await (await request(`/api/tasks/${taskId}/t3-run`)).json<T3TaskRunLiveResponse>();
    expect(offline.run).toMatchObject({ state: "offline", headSha: metadata.headSha, diffStat: metadata.diffStat });
  }

  it("reports metadata through authenticated MCP (with or without runId) and refreshes branch/PRs including root-checkout worktree fallback", async () => {
    await connectT3Host();
    const project = await (
      await request("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Git metadata", key: "GIT" }),
      })
    ).json<Project>();
    const task = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Git metadata" }),
      })
    ).json<Task>();
    const store = new T3D1Store(env.DB);
    const run = await store.saveAgentRun({
      id: defaultIdGenerator(),
      taskId: task.id,
      t3ProjectId: "t3-project",
      threadId: "thread-abc-123",
      state: "working",
      startedAt: Date.now(),
      updatedAt: Date.now(),
    });
    const metadata = {
      branch: "feature/bit-162",
      headSha: "a".repeat(40),
      diffStat: { filesChanged: 2, insertions: 5, deletions: 1 },
      pullRequestUrls: ["https://github.com/example/repo/pull/1"],
    };
    const report: ReportFn = async (overrides = {}) => {
      const response = await app.request(
        `${BASE_URL}/mcp`,
        {
          method: "POST",
          headers: {
            Authorization: TEST_MCP_AUTH_HEADER,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "report_t3_git_metadata",
              arguments: { taskId: task.id, runId: run.id, threadId: run.threadId, metadata, ...overrides },
            },
          }),
        },
        env,
      );
      expect(response.status).toBe(200);
      const raw = await response.text();
      const line = raw.split("\n").find((item) => item.startsWith("data: "));
      return JSON.parse(line ? line.slice(6) : raw) as McpReportResult;
    };
    const assertOk = async (overrides: Record<string, unknown> = {}) => {
      expect((await report(overrides)).result?.isError).not.toBe(true);
    };
    await assertOk();
    expect(await store.getAgentRunByTaskId(task.id)).toMatchObject(metadata);
    await assertOk({ threadId: undefined, metadata: { branch: "feature/run-id-only" } });
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/run-id-only");
    await assertOk({ threadId: undefined, metadata: { diffStat: { filesChanged: 0, insertions: 0, deletions: 0 } } });
    expect(await store.getAgentRunByTaskId(task.id)).toMatchObject({ ...metadata, branch: "feature/run-id-only" });
    await assertOk({ runId: undefined, metadata: { branch: "feature/no-run-id" } });
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/no-run-id");
    await expect(
      reportTaskT3GitMetadata(
        {
          store,
          storage: new D1Storage({ db: env.DB, orgId: defaultIdGenerator() }),
          encryptionKey: TEST_T3_ENCRYPTION_KEY,
        },
        { taskId: task.id, runId: run.id, threadId: run.threadId, metadata: { branch: "foreign" } },
      ),
    ).rejects.toThrow();
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/no-run-id");
    await assertGitMetadataDiagnostics(report, request, project.id);
    expect((await request(`/api/tasks/${task.id}/complete`, { method: "POST" })).status).toBe(200);
    await assertOk({ threadId: undefined, metadata: { branch: "feature/after-complete" } });
    expect((await store.getAgentRunByTaskId(task.id))?.branch).toBe("feature/after-complete");
    const invalid = await report({ metadata: { pullRequestUrls: ["javascript:alert(1)"] } });
    expect(Boolean(invalid.error) || invalid.result?.isError).toBe(true);
    await assertLiveGitMetadataRefresh({ request, mockState, store, taskId: task.id, metadata });
  });
});
