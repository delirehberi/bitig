import { InMemoryStorage } from "@bitig/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";
import { parseResult } from "./harness";
import { registerBitigTools } from "../register";

describe("explicit task hierarchy MCP tools (#BIT-195)", () => {
  async function connectWith(
    storage: InMemoryStorage,
    options?: Parameters<typeof registerBitigTools>[2],
  ): Promise<{ client: Client; server: McpServer }> {
    const server = new McpServer({ name: "bitig-test", version: "1.0.0" });
    registerBitigTools(server, storage, options);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: "client-test", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
    return { client, server };
  }

  it("supports parentId on add_task/update_task, returns explicit parent/children on get_task, and enforces hierarchy & delegation guards", async () => {
    const storage = new InMemoryStorage();
    const bitig = await storage.createProject({ name: "Bitig", key: "BIT" });
    const other = await storage.createProject({ name: "Other", key: "OTH" });
    const assertHierarchyMutationAllowed = vi.fn().mockResolvedValue(undefined);
    const { client, server } = await connectWith(storage, { assertHierarchyMutationAllowed });

    try {
      const parentRes = await client.callTool({
        name: "add_task",
        arguments: {
          projectId: "BIT",
          title: "Parent epic",
          description: "Mentions #BIT-2 only as reference",
        },
      });
      const parent = parseResult(parentRes) as {
        id: string;
        code: string;
      };

      const childRes = await client.callTool({
        name: "add_task",
        arguments: {
          projectId: bitig.id,
          title: "Explicit child",
          parentId: parent.code,
        },
      });
      expect(childRes.isError).toBeFalsy();
      const child = parseResult(childRes) as {
        id: string;
        code: string;
        parentId: string;
      };
      expect(child.parentId).toBe(parent.id);

      const mentionOnlyRes = await client.callTool({
        name: "add_task",
        arguments: {
          projectId: "BIT",
          title: "Standalone mentioned task",
        },
      });
      const mentionOnly = parseResult(mentionOnlyRes) as {
        id: string;
        code: string;
      };

      // Cross-project parenting is rejected
      const crossProjRes = await client.callTool({
        name: "add_task",
        arguments: {
          projectId: other.id,
          title: "Foreign child",
          parentId: parent.code,
        },
      });
      expect(crossProjRes.isError).toBe(true);

      // Cycle is rejected
      const cycleRes = await client.callTool({
        name: "update_task",
        arguments: {
          id: parent.code,
          parentId: child.code,
        },
      });
      expect(cycleRes.isError).toBe(true);

      // get_task separates explicit parent/children from mentions
      const gotParent = parseResult(await client.callTool({ name: "get_task", arguments: { id: parent.code } })) as {
        parent: unknown;
        children: { id: string; code: string }[];
        mentions: { id: string; code: string }[];
      };
      expect(gotParent.parent).toBeNull();
      expect(gotParent.children.map((c) => c.id)).toEqual([child.id]);
      expect(gotParent.mentions.map((m) => m.id)).toEqual([child.id]);

      // Adding mention-only reference does NOT make it a child
      await client.callTool({
        name: "update_task",
        arguments: { id: parent.code, description: `Mentions #${child.code} and #${mentionOnly.code}` },
      });
      const gotParentAfterMention = parseResult(
        await client.callTool({ name: "get_task", arguments: { id: parent.code } }),
      ) as {
        children: { id: string }[];
        mentions: { id: string }[];
      };
      expect(gotParentAfterMention.children.map((c) => c.id)).toEqual([child.id]);
      expect(gotParentAfterMention.mentions.map((m) => m.id)).toEqual([child.id, mentionOnly.id]);

      // Cannot delete parent while child still points to it
      const deleteWithChild = await client.callTool({
        name: "delete_task",
        arguments: { id: parent.code },
      });
      expect(deleteWithChild.isError).toBe(true);

      // Detaching calls assertHierarchyMutationAllowed and succeeds
      const detached = await client.callTool({
        name: "update_task",
        arguments: { id: child.code, parentId: null },
      });
      expect(detached.isError).toBeFalsy();
      expect(assertHierarchyMutationAllowed).toHaveBeenCalledWith({ action: "reparent", taskId: child.id });

      const deletedParent = await client.callTool({
        name: "delete_task",
        arguments: { id: parent.code },
      });
      expect(deletedParent.isError).toBeFalsy();
      expect(assertHierarchyMutationAllowed).toHaveBeenCalledWith({ action: "delete", taskId: parent.id });
    } finally {
      await client.close();
      await server.close();
    }
  });

  it("exposes read-only list_legacy_hierarchy_inventory without mutating tasks", async () => {
    const storage = new InMemoryStorage();
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    const umbrella = await storage.saveTask({
      projectId: project.id,
      title: "Umbrella",
      description: "Covers #BIT-2",
    });
    const candidate = await storage.saveTask({
      projectId: project.id,
      title: "Candidate child",
    });
    const { client, server } = await connectWith(storage);

    try {
      const res = await client.callTool({
        name: "list_legacy_hierarchy_inventory",
        arguments: { projectId: "BIT" },
      });
      expect(res.isError).toBeFalsy();
      const inventory = parseResult(res) as {
        hierarchyMode: string;
        totalTasks: number;
        alreadyParentedCount: number;
        candidates: {
          childTaskId: string;
          proposedParentId: string;
          provenance: string[];
          conflicts: string[];
          importable: boolean;
        }[];
      };
      expect(inventory.hierarchyMode).toBe("explicit");
      expect(inventory.totalTasks).toBe(2);
      expect(inventory.alreadyParentedCount).toBe(0);
      expect(inventory.candidates).toEqual([
        expect.objectContaining({
          childTaskId: candidate.id,
          proposedParentId: umbrella.id,
          provenance: ["description_mention"],
          conflicts: [],
          importable: true,
        }),
      ]);
      // Inventory is strictly read-only
      expect((await storage.getTask(candidate.id))?.parentId).toBeUndefined();
    } finally {
      await client.close();
      await server.close();
    }
  });
});
