import { describe, expect, it } from "vitest";
import { isHiddenUnderUmbrella } from "./umbrella";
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
  describe("isHiddenUnderUmbrella (#BIT-256)", () => {
    it("hides explicit same-project children of open parents, including nested umbrellas", () => {
      const top = makeTask(1, { status: "in_progress" });
      const nested = makeTask(2, { status: "todo", parentId: top.id });
      const leaf = makeTask(3, { status: "todo", parentId: nested.id });
      const doneChild = makeTask(4, { status: "done", parentId: top.id });
      const standalone = makeTask(5, { status: "todo", dependsOn: [top.id] });
      const byId = new Map([top, nested, leaf, doneChild, standalone].map((t) => [t.id, t]));

      expect(isHiddenUnderUmbrella(top, byId)).toBe(false);
      expect(isHiddenUnderUmbrella(nested, byId)).toBe(true);
      expect(isHiddenUnderUmbrella(leaf, byId)).toBe(true);
      expect(isHiddenUnderUmbrella(doneChild, byId)).toBe(true);
      expect(isHiddenUnderUmbrella(standalone, byId)).toBe(false);
    });

    it("shows children again once their parent is done or archived", () => {
      const doneParent = makeTask(10, { status: "done" });
      const archivedParent = makeTask(11, { status: "archived" });
      const childOfDone = makeTask(12, { status: "todo", parentId: doneParent.id });
      const childOfArchived = makeTask(13, { status: "in_progress", parentId: archivedParent.id });
      const grandchildOfDone = makeTask(14, { status: "todo", parentId: childOfDone.id });
      const byId = new Map(
        [doneParent, archivedParent, childOfDone, childOfArchived, grandchildOfDone].map((t) => [t.id, t]),
      );

      expect(isHiddenUnderUmbrella(childOfDone, byId)).toBe(false);
      expect(isHiddenUnderUmbrella(childOfArchived, byId)).toBe(false);
      // Grandchild still hides under open childOfDone while childOfDone is shown.
      expect(isHiddenUnderUmbrella(grandchildOfDone, byId)).toBe(true);
    });

    it("never hides tasks when parent is missing, cross-project, self, or in legacy mode", () => {
      const openParent = makeTask(20, { status: "todo" });
      const foreignParent = makeTask(21, { projectId: OTHER_PROJECT.id, status: "todo" });
      const validChild = makeTask(22, { parentId: openParent.id });
      const crossProjectChild = makeTask(23, { parentId: foreignParent.id });
      const missingParentChild = makeTask(24, { parentId: "01940000-0000-7000-8000-000000009999" });
      const selfParent = makeTask(25, {});
      const selfParented: Task = { ...selfParent, parentId: selfParent.id };
      const byId = new Map(
        [openParent, foreignParent, validChild, crossProjectChild, missingParentChild, selfParented].map((t) => [
          t.id,
          t,
        ]),
      );

      expect(isHiddenUnderUmbrella(crossProjectChild, byId)).toBe(false);
      expect(isHiddenUnderUmbrella(missingParentChild, byId)).toBe(false);
      expect(isHiddenUnderUmbrella(selfParented, byId)).toBe(false);
      expect(isHiddenUnderUmbrella(validChild, byId, "legacy")).toBe(false);
      expect(isHiddenUnderUmbrella(validChild, byId, "explicit")).toBe(true);
    });
  });
});
