import { describe, expect, it } from "vitest";
import { T3McpClient } from "../src/t3/client";

interface RpcRequest {
  id?: string | number;
  method: string;
  params?: { name: string; arguments: Record<string, unknown> };
}

describe("T3 checkpoint replacement checkout (BIT-298)", () => {
  it("binds the existing worktree without branch creation or origin reset", async () => {
    const calls: NonNullable<RpcRequest["params"]>[] = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      if (request.method !== "POST") return new Response(null, { status: 204 });
      const body = await request.json<RpcRequest>();
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      const headers = { "mcp-session-id": "test-session" };
      if (body.method === "initialize") {
        return Response.json(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2025-06-18",
              capabilities: { tools: {} },
              serverInfo: { name: "test", version: "1" },
            },
          },
          { headers },
        );
      }
      if (body.params) calls.push(body.params);
      return Response.json(
        {
          jsonrpc: "2.0",
          id: body.id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  threadId: "replacement",
                  branch: "bitig/BIT-1",
                  worktreePath: "/worktrees/BIT-1",
                }),
              },
            ],
          },
        },
        { headers },
      );
    };
    const client = new T3McpClient({ mcpUrl: "https://runtime.example/mcp", accessToken: "test-token", fetchFn });
    const result = await client.launchThread({
      projectId: "project-1",
      title: "Resume",
      prompt: "Checkpoint",
      clientRequestId: "failover:1:relaunch",
      workspaceStrategy: "worktree",
      worktreePath: "/worktrees/BIT-1",
      branch: "bitig/BIT-1",
      baseRef: "ignored",
      startFromOrigin: true,
      runtimeMode: "approval-required",
    });
    expect(result.threadId).toBe("replacement");
    expect(calls).toEqual([
      {
        name: "t3_thread_launch",
        arguments: {
          projectId: "project-1",
          title: "Resume",
          message: "Checkpoint",
          clientRequestId: "failover:1:relaunch",
          runtimeMode: "approval-required",
          workspaceStrategy: { type: "existing_worktree", worktreePath: "/worktrees/BIT-1" },
        },
      },
    ]);
  });
});
