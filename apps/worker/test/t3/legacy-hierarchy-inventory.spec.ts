import type { Project, Task } from "@bitig/core";
import { beforeEach, describe, expect, it } from "vitest";
import type { createApp } from "../../src/index";
import { createMultiHostContext, createMultiHostRequests, createOrgMemberToken } from "./helpers/multi-host";

describe("legacy hierarchy inventory (#BIT-151)", () => {
  let multiApp: ReturnType<typeof createApp>;
  let testClientIp: string;

  const { multiRequest } = createMultiHostRequests(
    () => multiApp,
    () => testClientIp,
  );

  beforeEach(async () => {
    ({ multiApp, testClientIp } = await createMultiHostContext());
  });

  it("exposes read-only legacy hierarchy inventory and human-confirmed import with RBAC and conflict checks (#BIT-195)", async () => {
    const viewerAuth = await createOrgMemberToken("viewer", false);

    const projA = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Inventory A", key: "INVA" }),
      })
    ).json<Project>();
    const projB = await (
      await multiRequest("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Inventory B", key: "INVB" }),
      })
    ).json<Project>();

    const parentA = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          projectId: projA.id,
          title: "Umbrella: Parent A",
          description: "Covers #INVA-2 and cross-project #INVB-1",
        }),
      })
    ).json<Task>();
    const cleanChild = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: projA.id, title: "Clean child" }),
      })
    ).json<Task>();
    const foreignChild = await (
      await multiRequest("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: projB.id, title: "Foreign child" }),
      })
    ).json<Task>();

    const invRes = await multiRequest(`/api/tasks/hierarchy/inventory?projectId=${projA.id}`);
    expect(invRes.status).toBe(200);
    const inventory = await invRes.json<{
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
    }>();
    expect(inventory.hierarchyMode).toBe("explicit");
    expect(inventory.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          childTaskId: cleanChild.id,
          proposedParentId: parentA.id,
          provenance: ["description_mention"],
          conflicts: [],
          importable: true,
        }),
      ]),
    );
    const foreignCandidate = inventory.candidates.find((c) => c.childTaskId === foreignChild.id);
    expect(foreignCandidate).toMatchObject({
      childTaskId: foreignChild.id,
      proposedParentId: parentA.id,
      importable: false,
    });
    expect(foreignCandidate?.conflicts).toContain("cross_project");

    // Inventory never auto-promotes
    const checkUnchanged = await (await multiRequest(`/api/tasks/${cleanChild.id}`)).json<Task>();
    expect(checkUnchanged.parentId).toBeUndefined();

    // RBAC: viewer cannot import
    const viewerImport = await multiRequest("/api/tasks/hierarchy/import", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: viewerAuth },
      body: JSON.stringify({ edges: [{ childTaskId: cleanChild.id, parentTaskId: parentA.id }] }),
    });
    expect(viewerImport.status).toBe(403);

    // Editor/owner imports clean + cross-project edge -> clean succeeds, cross-project rejected
    const importRes = await multiRequest("/api/tasks/hierarchy/import", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        edges: [
          { childTaskId: cleanChild.id, parentTaskId: parentA.id },
          { childTaskId: foreignChild.id, parentTaskId: parentA.id },
        ],
      }),
    });
    expect(importRes.status).toBe(200);
    const importBody = await importRes.json<{
      imported: { childTaskId: string; parentTaskId: string }[];
      rejected: { childTaskId: string; parentTaskId: string; reason: string }[];
    }>();
    expect(importBody.imported).toEqual([
      {
        childTaskId: cleanChild.id,
        childCode: "INVA-2",
        parentTaskId: parentA.id,
        parentCode: "INVA-1",
      },
    ]);
    expect(importBody.rejected).toHaveLength(1);
    expect(importBody.rejected[0]?.childTaskId).toBe(foreignChild.id);

    const afterImport = await (await multiRequest(`/api/tasks/${cleanChild.id}`)).json<Task>();
    expect(afterImport.parentId).toBe(parentA.id);

    // Re-importing already-parented edge is rejected safely (non-overwrite)
    const secondImport = await (
      await multiRequest("/api/tasks/hierarchy/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ edges: [{ childTaskId: cleanChild.id, parentTaskId: parentA.id }] }),
      })
    ).json<{ imported: unknown[]; rejected: { reason: string }[] }>();
    expect(secondImport.imported).toEqual([]);
    expect(secondImport.rejected).toHaveLength(1);
  });
});
