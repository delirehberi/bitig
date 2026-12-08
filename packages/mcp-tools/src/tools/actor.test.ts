import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resolveMcpActor } from "../register";
import { openHarness, type Harness } from "./harness";

describe("MCP actor attribution", () => {
  let harness: Harness;
  let server: Harness["server"];
  const call: Harness["call"] = (name, args) => harness.call(name, args);
  const approve: Harness["approve"] = (id) => harness.approve(id);

  beforeEach(async () => {
    harness = await openHarness();
    ({ server } = harness);
  });

  afterEach(async () => {
    await harness.close();
  });

  it("automatically attributes task creation, status changes, updates, and completion to the MCP client", async () => {
    const project = (await call("create_project", { name: "Bitig", key: "BIT" })).data as { id: string };

    const created = (await call("add_task", {
      projectId: project.id,
      title: "LLM Marked Task",
    })) as {
      data: {
        id: string;
        createdBy?: string;
        updatedBy?: string;
        activity?: { action: string; actor: string; toStatus?: string }[];
      };
    };
    expect(created.data.createdBy).toBe("client-test");
    expect(created.data.updatedBy).toBe("client-test");
    expect(created.data.activity).toEqual([
      expect.objectContaining({ action: "created", actor: "client-test", toStatus: "todo" }),
    ]);
    await approve(created.data.id);

    const started = (await call("update_task", {
      id: "BIT-1",
      status: "in_progress",
    })) as {
      data: {
        startedBy?: string;
        updatedBy?: string;
        activity?: { action: string; actor: string; fromStatus?: string; toStatus?: string }[];
      };
    };
    expect(started.data.startedBy).toBe("client-test");
    expect(started.data.updatedBy).toBe("client-test");
    expect(started.data.activity).toHaveLength(2);
    expect(started.data.activity?.[1]).toMatchObject({
      action: "status_changed",
      actor: "client-test",
      fromStatus: "todo",
      toStatus: "in_progress",
    });

    const planned = (await call("set_plan", {
      task: "BIT-1",
      steps: ["Inspect", "Verify"],
    })) as {
      data: {
        updatedBy?: string;
        activity?: { action: string; actor: string }[];
      };
    };
    expect(planned.data.updatedBy).toBe("client-test");
    expect(planned.data.activity?.at(-1)).toMatchObject({ action: "updated", actor: "client-test" });

    await call("add_comment", { taskId: "BIT-1", body: "Ready to close" });
    const afterComment = await harness.storage.getTask(created.data.id);
    expect(afterComment?.updatedBy).toBe("client-test");

    const completed = (await call("complete_task", { id: "BIT-1" })) as {
      data: {
        completedBy?: string;
        updatedBy?: string;
        activity?: { action: string; actor: string; fromStatus?: string; toStatus?: string }[];
      };
    };
    expect(completed.data.completedBy).toBe("client-test");
    expect(completed.data.updatedBy).toBe("client-test");
    expect(completed.data.activity?.at(-1)).toMatchObject({
      action: "completed",
      actor: "client-test",
      fromStatus: "in_progress",
      toStatus: "done",
    });
  });

  it("resolves actor precedence across headers, clientInfo, managed token label fallback, user-agent, and mcp", () => {
    const freshServer = new McpServer({ name: "bitig", version: "1.0.0" });
    expect(
      resolveMcpActor(
        server,
        { requestInfo: { headers: { "x-bitig-agent": "antigravity", "user-agent": "codex-cli/1.0" } } },
        "token-label",
      ),
    ).toBe("antigravity");
    expect(
      resolveMcpActor(
        freshServer,
        { requestInfo: { headers: { "x-agent-name": "codex" }, url: new URL("https://bitig.test/mcp?agent=ignored") } },
        "token-label",
      ),
    ).toBe("codex");
    expect(
      resolveMcpActor(
        freshServer,
        { requestInfo: { url: new URL("https://bitig.test/mcp?agent=query-agent") } },
        "token-label",
      ),
    ).toBe("query-agent");
    expect(
      resolveMcpActor(server, { requestInfo: { headers: { "user-agent": "codex-cli/1.0" } } }, "token-label"),
    ).toBe("client-test");
    expect(
      resolveMcpActor(freshServer, { requestInfo: { headers: { "user-agent": "codex-cli/1.0" } } }, "managed-label"),
    ).toBe("managed-label");
    expect(resolveMcpActor(freshServer, undefined, () => "claude-code")).toBe("claude-code");
    expect(
      resolveMcpActor(freshServer, {
        requestInfo: { headers: { "user-agent": "claude-desktop/1.2.0" } },
      }),
    ).toBe("claude-desktop");
    expect(
      resolveMcpActor(freshServer, {
        requestInfo: { headers: { "user-agent": "node-fetch/3.0" } },
      }),
    ).toBe("mcp");
    expect(resolveMcpActor(freshServer)).toBe("mcp");
  });
});
