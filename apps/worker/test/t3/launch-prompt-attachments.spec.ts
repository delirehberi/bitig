import type { AgentRun, Project, Task } from "@bitig/core";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { TEST_MCP_AUTH_HEADER } from "../constants";
import { BASE_URL } from "./helpers/constants";
import { createT3TestContext } from "./helpers/context";
import type { T3TestContext } from "./helpers/context";
import type { MockT3ServerState } from "./helpers/mock-state";

describe("T3 Code integration: attachments in launch prompts", () => {
  let mockState: MockT3ServerState;
  let app: T3TestContext["app"];
  let request: T3TestContext["request"];
  let connectT3Host: T3TestContext["connectT3Host"];

  beforeEach(async () => {
    ({ mockState, app, request, connectT3Host } = await createT3TestContext());
  });

  it("includes task and umbrella attachments in initial and fresh follow-up launch prompts (#BIT-304)", async () => {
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

    async function callMcpTool(
      name: string,
      args: Record<string, unknown>,
    ): Promise<{ isError?: boolean; text: string }> {
      const res = await app.request(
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
      return {
        ...(payload.result?.isError ? { isError: true } : {}),
        text: payload.result?.content?.[0]?.text ?? "",
      };
    }

    function lastLaunchPrompt(): string {
      const prompt = mockState.toolCalls.findLast((c) => c.name === "t3_thread_launch")?.arguments.message;
      return typeof prompt === "string" ? prompt : "";
    }

    // 1. No-attachment task: neither ## Attachments nor ## Umbrella Task Attachments appears.
    const plainTask = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Plain task without attachments" }),
      })
    ).json<Task>();
    mockState.launchThreadId = "thread-plain";
    expect(
      (
        await request(`/api/tasks/${plainTask.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);
    const plainLaunchPrompt = lastLaunchPrompt();
    expect(plainLaunchPrompt).not.toContain("## Attachments");
    expect(plainLaunchPrompt).not.toContain("## Umbrella Task Attachments");

    // 2. Task-only attachments: small text inlined; binary & oversized text listed with get_attachment hints.
    const taskWithAtts = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Task with own attachments" }),
      })
    ).json<Task>();
    const smallSpec = await (
      await request(`/api/tasks/${taskWithAtts.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "spec.md",
          mimeType: "text/markdown",
          content: "# Task Spec\n\nImplement attachment inlining.\n",
        }),
      })
    ).json<{ id: string; size: number }>();
    const binaryImg = await (
      await request(`/api/tasks/${taskWithAtts.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "mockup.png",
          mimeType: "image/png",
          data: "iVBORw0KGgo=",
        }),
      })
    ).json<{ id: string; size: number }>();
    const hugeLog = await (
      await request(`/api/tasks/${taskWithAtts.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "huge.log",
          mimeType: "text/plain",
          content: "L".repeat(40_000),
        }),
      })
    ).json<{ id: string; size: number }>();

    mockState.launchThreadId = "thread-task-atts";
    expect(
      (
        await request(`/api/tasks/${taskWithAtts.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);
    const taskAttsPrompt = lastLaunchPrompt();
    expect(taskAttsPrompt).toContain("## Attachments");
    expect(taskAttsPrompt).toContain(
      `### \`spec.md\` (\`text/markdown\`, ${String(smallSpec.size)} bytes, id: \`${smallSpec.id}\`)`,
    );
    expect(taskAttsPrompt).toContain("Implement attachment inlining.");
    expect(taskAttsPrompt).toContain(
      `\`mockup.png\` (id: \`${binaryImg.id}\`, image/png, ${String(binaryImg.size)} bytes) — inspect with \`get_attachment({ id: "${binaryImg.id}" })\``,
    );
    expect(taskAttsPrompt).toContain(
      `\`huge.log\` (id: \`${hugeLog.id}\`, text/plain, ${String(hugeLog.size)} bytes, too large to inline (32768-byte limit)) — inspect with \`get_attachment({ id: "${hugeLog.id}" })\``,
    );
    expect(taskAttsPrompt).not.toContain("L".repeat(200));
    expect(taskAttsPrompt).not.toContain("## Umbrella Task Attachments");

    // 3. Umbrella + child tasks: child launched from umbrella receives both its own and umbrella's attachments.
    const umbrella = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, title: "Umbrella with plan" }),
      })
    ).json<Task>();
    const umbrellaPlan = await (
      await request(`/api/tasks/${umbrella.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "umbrella-plan.md",
          mimeType: "text/markdown",
          content: "# Umbrella Plan\n\nShared architecture decisions.\n",
        }),
      })
    ).json<{ id: string; size: number }>();
    const umbrellaPdf = await (
      await request(`/api/tasks/${umbrella.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "diagram.pdf",
          mimeType: "application/pdf",
          data: "JVBERi0xLjQ=",
        }),
      })
    ).json<{ id: string; size: number }>();

    const childWithOwnAtt = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: umbrella.id,
          title: "Child task with own attachment",
        }),
      })
    ).json<Task>();
    const childNote = await (
      await request(`/api/tasks/${childWithOwnAtt.id}/attachments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "child-notes.txt",
          mimeType: "text/plain",
          content: "Specific child implementation detail.",
        }),
      })
    ).json<{ id: string; size: number }>();

    const childDirect = await (
      await request("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: project.id,
          parentId: umbrella.id,
          title: "Child task launched standalone",
        }),
      })
    ).json<Task>();

    mockState.launchThreadId = "thread-umbrella-att";
    const startUmbrella = await (
      await request(`/api/tasks/${umbrella.id}/t3-run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceStrategy: "worktree" }),
      })
    ).json<{ run: AgentRun; code: string }>();
    const umbrellaLaunchPrompt = lastLaunchPrompt();
    expect(umbrellaLaunchPrompt).toContain("## Attachments");
    expect(umbrellaLaunchPrompt).toContain("Shared architecture decisions.");
    expect(umbrellaLaunchPrompt).not.toContain("## Umbrella Task Attachments");

    await callMcpTool("report_t3_git_metadata", {
      taskId: startUmbrella.code,
      runId: startUmbrella.run.id,
      threadId: "thread-umbrella-att",
      metadata: {
        branch: `bitig/${startUmbrella.code}`,
        headSha: "0000000000000000000000000000000000000001",
        worktreePath: "/tmp/worktrees/umbrella",
        dirty: false,
      },
    });

    mockState.launchThreadId = "thread-child-att";
    const startChildRes = await callMcpTool("start_t3_thread", {
      taskId: childWithOwnAtt.id,
      parentTaskId: startUmbrella.code,
    });
    expect(startChildRes.isError).toBeUndefined();
    const childLaunchPrompt = lastLaunchPrompt();
    expect(childLaunchPrompt).toContain("## Attachments");
    expect(childLaunchPrompt).toContain(
      `### \`child-notes.txt\` (\`text/plain\`, ${String(childNote.size)} bytes, id: \`${childNote.id}\`)`,
    );
    expect(childLaunchPrompt).toContain("Specific child implementation detail.");
    expect(childLaunchPrompt).toContain("## Umbrella Task");
    expect(childLaunchPrompt).toContain(`## Umbrella Task Attachments (${startUmbrella.code})`);
    expect(childLaunchPrompt).toContain(
      `### \`umbrella-plan.md\` (\`text/markdown\`, ${String(umbrellaPlan.size)} bytes, id: \`${umbrellaPlan.id}\`)`,
    );
    expect(childLaunchPrompt).toContain("Shared architecture decisions.");
    expect(childLaunchPrompt).toContain(
      `\`diagram.pdf\` (id: \`${umbrellaPdf.id}\`, application/pdf, ${String(umbrellaPdf.size)} bytes) — inspect with \`get_attachment({ id: "${umbrellaPdf.id}" })\``,
    );

    // 4. Explicit child launched directly (without parentTaskId) still gets umbrella attachments, without umbrella child-branch rules.
    mockState.launchThreadId = "thread-child-direct";
    expect(
      (
        await request(`/api/tasks/${childDirect.id}/t3-run`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceStrategy: "worktree" }),
        })
      ).status,
    ).toBe(201);
    const directChildPrompt = lastLaunchPrompt();
    expect(directChildPrompt).not.toContain("## Attachments");
    expect(directChildPrompt).not.toContain("## Umbrella Task\n");
    expect(directChildPrompt).toContain(`## Umbrella Task Attachments (${startUmbrella.code})`);
    expect(directChildPrompt).toContain("Shared architecture decisions.");
    expect(directChildPrompt).toContain(`get_attachment({ id: "${umbrellaPdf.id}" })`);

    // 5. Fresh follow-up session also carries umbrella attachments.
    mockState.threadStatus = "completed";
    mockState.recentRunStatus = "completed";
    mockState.activeRunId = null;
    mockState.launchThreadId = "thread-child-direct-fresh";
    const followUpRes = await request(`/api/tasks/${childDirect.id}/t3-run/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        body: "Please follow up on section 2 of the plan.",
        author: "emre",
        freshSession: true,
      }),
    });
    expect(followUpRes.status).toBe(201);
    const freshPrompt = lastLaunchPrompt();
    expect(freshPrompt).toContain("## Follow-Up Instruction (Fresh T3 Session)");
    expect(freshPrompt).toContain(`## Umbrella Task Attachments (${startUmbrella.code})`);
    expect(freshPrompt).toContain("Shared architecture decisions.");
  });
});
