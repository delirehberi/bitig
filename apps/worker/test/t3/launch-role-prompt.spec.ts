import type { AgentRun, Project, Task } from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import roleTablesMigration from "../../../../packages/storage-d1/migrations/0042_futuristic_darkhawk.sql?raw";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

const JUNIOR_DEVELOPER_ROLE_ID = "01a30000-0000-7000-8000-000000000001";
const JSON_HEADERS = { "Content-Type": "application/json" };

describe("T3 Code integration: role-assigned launch", () => {
  let mockState: MockT3ServerState;
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, request, connectT3Host } = await createT3TestContext());
    // The T3 spec schema has no role tables, so they come from migration 0042.
    for (const statement of roleTablesMigration.split("--> statement-breakpoint")) {
      await env.DB.prepare(statement.trim()).run();
    }
  });

  async function post<T>(path: string, body: unknown, method = "POST"): Promise<T> {
    const response = await request(path, { method, headers: JSON_HEADERS, body: JSON.stringify(body) });
    expect(response.ok, path).toBe(true);
    return response.json<T>();
  }

  it("starts a role-assigned task with the composed role prompt and records the role version on the run (#BIT-231)", async () => {
    await connectT3Host();
    const project = await post<Project>("/api/projects", { name: "Bitig", key: "BIT" });
    await post(
      `/api/t3/mappings/${project.id}`,
      { t3ProjectId: "t3-proj-bitig", t3ProjectTitle: "Bitig Workspace" },
      "PUT",
    );
    const task = await post<Task>("/api/tasks", {
      projectId: project.id,
      title: "Fix the login form",
      roleId: JUNIOR_DEVELOPER_ROLE_ID,
    });
    expect(task.roleId).toBe(JUNIOR_DEVELOPER_ROLE_ID);

    mockState.launchThreadId = "thread-role-task";
    const started = await post<{ run: AgentRun }>(`/api/tasks/${task.id}/t3-run`, { workspaceStrategy: "worktree" });
    expect(started.run).toMatchObject({
      roleId: JUNIOR_DEVELOPER_ROLE_ID,
      roleTemplateVersion: 2,
      roleForkedFromVersion: 2,
    });

    const launch = mockState.toolCalls.find((call) => call.name === "t3_thread_launch");
    const launchedPrompt = typeof launch?.arguments.message === "string" ? launch.arguments.message : "";
    expect(launchedPrompt).toContain("## Role: Junior Web Developer");
    expect(launchedPrompt).toContain("You are a junior web developer.");
    expect(launchedPrompt.indexOf("## Role: Junior Web Developer")).toBeLessThan(
      launchedPrompt.indexOf(`# BIT-${String(task.number)}: Fix the login form`),
    );
  });
});
