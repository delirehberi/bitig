import { describe, expect, it } from "vitest";
import { buildLegacyHierarchyInventory } from "./umbrella";
import type { Project, Task } from "./types";

const TIMESTAMP = "2026-11-12T10:00:00.000Z";

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig",
  key: "BIT",
  description: "",
  kind: "paid",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

const OTHER_PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000002",
  name: "Other",
  key: "OTH",
  description: "",
  kind: "hobby",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

function makeTask(number: number, overrides: Partial<Task> = {}): Task {
  return {
    id: `01940000-0000-7000-8000-${String(number).padStart(12, "0")}`,
    projectId: PROJECT.id,
    title: `Task ${String(number)}`,
    description: "",
    status: "todo",
    number,
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    ...overrides,
  };
}

describe("umbrella domain helpers (#BIT-191, #BIT-195)", () => {
  describe("buildLegacyHierarchyInventory", () => {
    it("surfaces inferred edges with provenance and conflict flags without mutating tasks", () => {
      const parentA = makeTask(1, {
        title: "Umbrella A",
        checklist: [{ text: "#BIT-3", done: false }],
        description: "Also touches #BIT-4 and #OTH-1",
      });
      const parentB = makeTask(2, {
        title: "Umbrella B",
        checklist: [{ text: "#BIT-3", done: false }],
      });
      const multiChild = makeTask(3, {
        title: "Ambiguous child",
        dependsOn: [parentA.id],
      });
      const alreadyChild = makeTask(4, {
        title: "Already parented child",
        parentId: parentA.id,
      });
      const foreignChild = makeTask(1, {
        id: "01940000-0000-7000-8000-000000000201",
        projectId: OTHER_PROJECT.id,
        title: "Other project task",
      });

      const inventory = buildLegacyHierarchyInventory({
        tasks: [parentA, parentB, multiChild, alreadyChild, foreignChild],
        projects: [PROJECT, OTHER_PROJECT],
        runs: [
          {
            id: "01940000-0000-7000-8000-000000009003",
            taskId: multiChild.id,
            parentTaskId: parentA.id,
            t3ProjectId: "t3",
            threadId: "t-3",
            state: "working",
            startedAt: TIMESTAMP,
            updatedAt: TIMESTAMP,
          },
        ],
        hierarchyMode: "explicit",
      });

      expect(inventory.hierarchyMode).toBe("explicit");
      expect(inventory.alreadyParentedCount).toBe(1);

      const multiA = inventory.candidates.find(
        (c) => c.childTaskId === multiChild.id && c.proposedParentId === parentA.id,
      );
      expect(multiA).toMatchObject({
        childCode: "BIT-3",
        proposedParentCode: "BIT-1",
        alternateParentIds: [parentB.id],
        importable: true,
      });
      expect(multiA?.provenance).toContain("run_parent_task");
      expect(multiA?.provenance).toContain("checklist_mention");
      expect(multiA?.provenance).toContain("reverse_dependency");
      expect(multiA?.conflicts).toContain("multiple_parents");
      expect(multiA?.conflicts).toContain("parent_dependency");

      const already = inventory.candidates.find((c) => c.childTaskId === alreadyChild.id);
      expect(already).toMatchObject({
        conflicts: ["already_parented"],
        importable: false,
      });

      const crossProject = inventory.candidates.find((c) => c.childTaskId === foreignChild.id);
      expect(crossProject).toMatchObject({
        conflicts: ["cross_project"],
        importable: false,
      });
    });
  });
});
