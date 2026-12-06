import { InMemoryStorage, T3WorkspaceBusyError } from "@bitig/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";
import { registerBitigTools } from "../register";

describe("start_t3_thread workspace guard (#BIT-134)", () => {
  it("reports a busy root checkout as a WORKSPACE_BUSY tool error", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    const task = await storage.saveTask({ projectId: project.id, title: "Wants the root checkout" });
    const busy = new T3WorkspaceBusyError({ threadId: "thread-1", state: "working", taskCode: "BIT-9" });
    const startT3Thread = vi.fn(() => Promise.reject(busy));
    const server = new McpServer({ name: "bitig-test", version: "1.0.0" });
    registerBitigTools(server, storage, { startT3Thread });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "client-test", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);

    try {
      const result = await client.callTool({
        name: "start_t3_thread",
        arguments: { taskId: "BIT-1", workspaceStrategy: "root" },
      });
      expect(result.isError).toBe(true);
      expect((result.content as { text: string }[])[0]?.text).toBe(`[WORKSPACE_BUSY] ${busy.message}`);
      expect(startT3Thread).toHaveBeenCalledWith(expect.objectContaining({ taskId: task.id, workspaceStrategy: "root" }));
      expect((await storage.getTask(task.id))?.status).toBe("todo");
    } finally {
      await client.close();
      await server.close();
    }
  });
});

describe("umbrella task child sessions (#BIT-141)", () => {
  async function connect(
    storage: InMemoryStorage,
    options: Parameters<typeof registerBitigTools>[2],
  ): Promise<{ client: Client; server: McpServer }> {
    const server = new McpServer({ name: "bitig-test", version: "1.0.0" });
    registerBitigTools(server, storage, options);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "client-test", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    return { client, server };
  }

  it("does not exempt parentTaskId dependencies in explicit mode, and preserves the exemption in legacy mode (#BIT-141, #BIT-195)", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    const umbrella = await storage.saveTask({ projectId: project.id, title: "Umbrella", status: "in_progress" });
    const other = await storage.saveTask({ projectId: project.id, title: "Unfinished other" });
    const child = await storage.saveTask({
      projectId: project.id,
      title: "Child",
      parentId: umbrella.id,
      dependsOn: [umbrella.id],
    });
    const blocked = await storage.saveTask({
      projectId: project.id,
      title: "Blocked child",
      parentId: umbrella.id,
      dependsOn: [umbrella.id, other.id],
    });
    const startT3Thread = vi.fn((input: { taskId: string }) =>
      storage.getTask(input.taskId).then((task) => {
        if (!task) throw new Error("missing task");
        return {
          run: {
            id: "0196ed60-0000-7000-8000-000000000099",
            taskId: task.id,
            t3ProjectId: "t3",
            threadId: "thread-child",
            state: "working" as const,
            startedAt: task.createdAt,
            updatedAt: task.createdAt,
          },
          task,
        };
      }),
    );

    const explicitConn = await connect(storage, { startT3Thread });
    try {
      const explicitBlocked = await explicitConn.client.callTool({
        name: "start_t3_thread",
        arguments: { taskId: "BIT-3", parentTaskId: "BIT-1" },
      });
      expect(explicitBlocked.isError).toBe(true);
      expect((explicitBlocked.content as { text: string }[])[0]?.text).toContain("BIT-1");
      expect(startT3Thread).not.toHaveBeenCalled();
    } finally {
      await explicitConn.client.close();
      await explicitConn.server.close();
    }

    const legacyConn = await connect(storage, { startT3Thread, hierarchyMode: "legacy" });
    try {
      const withoutParent = await legacyConn.client.callTool({
        name: "start_t3_thread",
        arguments: { taskId: "BIT-3" },
      });
      expect(withoutParent.isError).toBe(true);
      expect(startT3Thread).not.toHaveBeenCalled();

      const started = await legacyConn.client.callTool({
        name: "start_t3_thread",
        arguments: { taskId: "BIT-3", parentTaskId: "BIT-1" },
      });
      expect(started.isError).toBeFalsy();
      expect(startT3Thread).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: child.id, parentTaskId: umbrella.id }),
      );

      const stillBlocked = await legacyConn.client.callTool({
        name: "start_t3_thread",
        arguments: { taskId: blocked.id, parentTaskId: "BIT-1" },
      });
      expect(stillBlocked.isError).toBe(true);
      expect((stillBlocked.content as { text: string }[])[0]?.text).toContain("BIT-2");
      expect(startT3Thread).toHaveBeenCalledTimes(1);
    } finally {
      await legacyConn.client.close();
      await legacyConn.server.close();
    }
  });

  it("runs onTaskFinished after complete_task and after update_task to done or archived only", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    const first = await storage.saveTask({ projectId: project.id, title: "First" });
    const second = await storage.saveTask({ projectId: project.id, title: "Second" });
    const third = await storage.saveTask({ projectId: project.id, title: "Third" });
    const onTaskFinished = vi.fn<(task: { id: string; status: string }) => Promise<void>>().mockResolvedValue(undefined);
    const { client, server } = await connect(storage, { onTaskFinished });

    try {
      await client.callTool({ name: "update_task", arguments: { id: "BIT-1", status: "in_progress" } });
      await client.callTool({ name: "update_task", arguments: { id: "BIT-1", title: "Renamed" } });
      expect(onTaskFinished).not.toHaveBeenCalled();

      await client.callTool({ name: "complete_task", arguments: { id: "BIT-1" } });
      await client.callTool({ name: "update_task", arguments: { id: "BIT-2", status: "done" } });
      await client.callTool({ name: "update_task", arguments: { id: "BIT-3", status: "archived" } });
      expect(onTaskFinished.mock.calls.map(([task]) => task.id)).toEqual([
        first.id,
        second.id,
        third.id,
      ]);
      expect(onTaskFinished).toHaveBeenNthCalledWith(1, expect.objectContaining({ status: "done" }));
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("delegates start_ready_children with resolved parentTaskId and runs onTaskNeedsHuman when needsHuman is set (#BIT-189)", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    const umbrella = await storage.saveTask({ projectId: project.id, title: "Umbrella", status: "in_progress" });
    const child = await storage.saveTask({ projectId: project.id, title: "Child", status: "in_progress" });

    const startReadyChildren = vi.fn().mockResolvedValue({
      started: [
        {
          taskId: child.id,
          code: "BIT-2",
          title: "Child",
          threadId: "thread-child-1",
          state: "working" as const,
          queued: false,
          workspaceStrategy: "worktree" as const,
        },
      ],
      skipped: [],
    });
    const onTaskNeedsHuman = vi.fn<(task: { id: string; needsHuman?: string }) => Promise<void>>().mockResolvedValue(
      undefined,
    );
    const onTaskNeedsHumanResolved = vi
      .fn<(task: { id: string; needsHuman?: string }) => Promise<void>>()
      .mockResolvedValue(undefined);
    const { client, server } = await connect(storage, {
      startReadyChildren,
      onTaskNeedsHuman,
      onTaskNeedsHumanResolved,
    });

    try {
      const batchRes = await client.callTool({
        name: "start_ready_children",
        arguments: { parentTaskId: "BIT-1", max: 2 },
      });
      expect(batchRes.isError).toBeFalsy();
      expect(startReadyChildren).toHaveBeenCalledWith(
        expect.objectContaining({ parentTaskId: umbrella.id, max: 2 }),
      );
      expect(JSON.parse((batchRes.content as { text: string }[])[0]?.text ?? "{}")).toMatchObject({
        started: [expect.objectContaining({ code: "BIT-2", threadId: "thread-child-1" })],
        skipped: [],
      });

      await client.callTool({
        name: "update_task",
        arguments: { id: "BIT-2", needsHuman: "Need API key" },
      });
      expect(onTaskNeedsHuman).toHaveBeenCalledTimes(1);
      expect(onTaskNeedsHuman).toHaveBeenCalledWith(
        expect.objectContaining({ id: child.id, needsHuman: "Need API key" }),
      );
      expect(onTaskNeedsHumanResolved).not.toHaveBeenCalled();

      await client.callTool({
        name: "update_task",
        arguments: { id: "BIT-2", needsHuman: null },
      });
      expect(onTaskNeedsHuman).toHaveBeenCalledTimes(1);
      expect(onTaskNeedsHumanResolved).toHaveBeenCalledTimes(1);
      expect(onTaskNeedsHumanResolved).toHaveBeenCalledWith(
        expect.objectContaining({ id: child.id }),
      );

      // A no-op clear on a task without needsHuman must not fire onTaskNeedsHumanResolved.
      await client.callTool({
        name: "update_task",
        arguments: { id: "BIT-2", needsHuman: null },
      });
      expect(onTaskNeedsHumanResolved).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("resolves parentTaskId and childTaskId codes in report_child_merge and records mergedSha (#BIT-190)", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    const umbrella = await storage.saveTask({ projectId: project.id, title: "Umbrella" });
    const child = await storage.saveTask({ projectId: project.id, title: "Child" });

    const reportChildMerge = vi.fn((input: { parentTaskId: string; childTaskId: string; mergedSha: string }) =>
      Promise.resolve({
        parentTaskId: input.parentTaskId,
        childTaskId: input.childTaskId,
        state: "done" as const,
        branch: "bitig/BIT-2",
        headSha: "1111111",
        mergedSha: input.mergedSha,
        startedAt: umbrella.createdAt,
        finishedAt: child.updatedAt,
        mergedAt: "2026-11-12T12:00:00.000Z",
      }),
    );
    const { client, server } = await connect(storage, { reportChildMerge });

    try {
      const mergedRes = await client.callTool({
        name: "report_child_merge",
        arguments: {
          parentTaskId: "BIT-1",
          childTaskId: "BIT-2",
          mergedSha: "abcdef1234567890abcdef1234567890abcdef12",
        },
      });
      expect(mergedRes.isError).toBeFalsy();
      expect(reportChildMerge).toHaveBeenCalledWith(
        {
          parentTaskId: umbrella.id,
          childTaskId: child.id,
          mergedSha: "abcdef1234567890abcdef1234567890abcdef12",
        },
        expect.anything(),
      );
      expect(JSON.parse((mergedRes.content as { text: string }[])[0]?.text ?? "{}")).toMatchObject({
        child: {
          parentTaskId: umbrella.id,
          childTaskId: child.id,
          mergedSha: "abcdef1234567890abcdef1234567890abcdef12",
          mergedAt: "2026-11-12T12:00:00.000Z",
        },
      });
    } finally {
      await client.close();
      await server.close();
    }
  });
});
