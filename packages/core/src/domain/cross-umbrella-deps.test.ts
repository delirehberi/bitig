import { describe, expect, it } from "vitest";
import {
  blockingTasksWithSync,
  crossUmbrellaDependsWarning,
  dependencyBlockerLabel,
  isCrossUmbrellaBranchDependency,
  type UmbrellaSyncFact,
} from "./cross-umbrella-deps";
function task(partial: {
  id: string;
  status: "todo" | "in_progress" | "done" | "archived";
  parentId?: string;
  dependsOn?: string[];
}): { id: string; status: "todo" | "in_progress" | "done" | "archived"; parentId?: string; dependsOn?: string[] } {
  return {
    id: partial.id,
    status: partial.status,
    ...(partial.parentId !== undefined ? { parentId: partial.parentId } : {}),
    ...(partial.dependsOn !== undefined ? { dependsOn: partial.dependsOn } : {}),
  };
}

const FACT_A: UmbrellaSyncFact = { umbrellaTaskId: "umb-a", hasSeparateBranch: true };
const FACT_B: UmbrellaSyncFact = { umbrellaTaskId: "umb-b", hasSeparateBranch: true };

describe("isCrossUmbrellaBranchDependency", () => {
  it("is true for children under different umbrellas with separate branches", () => {
    const facts = new Map([
      ["umb-a", FACT_A],
      ["umb-b", FACT_B],
    ]);
    expect(isCrossUmbrellaBranchDependency({ parentId: "umb-a" }, { parentId: "umb-b" }, facts)).toBe(true);
  });

  it("is false for siblings under the same umbrella", () => {
    expect(
      isCrossUmbrellaBranchDependency({ parentId: "umb-a" }, { parentId: "umb-a" }, new Map([["umb-a", FACT_A]])),
    ).toBe(false);
  });
});

describe("blockingTasksWithSync", () => {
  it("keeps unfinished dependencies", () => {
    const dep = task({ id: "dep", status: "in_progress", parentId: "umb-b" });
    const dependent = task({ id: "child", status: "todo", parentId: "umb-a", dependsOn: ["dep"] });
    const blockers = blockingTasksWithSync(
      dependent,
      new Map([["dep", dep]]),
      new Map([
        ["umb-a", FACT_A],
        ["umb-b", FACT_B],
      ]),
    );
    expect(blockers).toEqual([{ task: dep, reason: "unfinished" }]);
  });

  it("marks finished cross-umbrella deps as done_not_in_branch until synced", () => {
    const dep = task({ id: "dep", status: "done", parentId: "umb-b" });
    const dependent = task({ id: "child", status: "todo", parentId: "umb-a", dependsOn: ["dep"] });
    const blockers = blockingTasksWithSync(
      dependent,
      new Map([["dep", dep]]),
      new Map([
        ["umb-a", FACT_A],
        ["umb-b", { ...FACT_B, mergedToBaseAt: "2026-02-01T00:00:00.000Z" }],
      ]),
    );
    expect(blockers).toEqual([{ task: dep, reason: "done_not_in_branch" }]);
    expect(dependencyBlockerLabel("BIT-312", "done_not_in_branch")).toBe("BIT-312 (done, not in this branch)");
  });

  it("clears the block once the dependent umbrella synced after the blocker landed on base", () => {
    const dep = task({ id: "dep", status: "done", parentId: "umb-b" });
    const dependent = task({ id: "child", status: "todo", parentId: "umb-a", dependsOn: ["dep"] });
    const facts = new Map([
      ["umb-a", { ...FACT_A, syncedFromBaseAt: "2026-02-02T00:00:00.000Z" }],
      ["umb-b", { ...FACT_B, mergedToBaseAt: "2026-02-01T00:00:00.000Z" }],
    ]);
    expect(blockingTasksWithSync(dependent, new Map([["dep", dep]]), facts)).toEqual([]);
  });
});

describe("crossUmbrellaDependsWarning", () => {
  it("names both umbrellas and sync_umbrella_from_base", () => {
    const warning = crossUmbrellaDependsWarning({
      dependencyCode: "BIT-312",
      dependencyUmbrellaCode: "BIT-306",
      dependentUmbrellaCode: "BIT-291",
    });
    expect(warning).toContain("BIT-312");
    expect(warning).toContain("BIT-306");
    expect(warning).toContain("BIT-291");
    expect(warning).toContain("sync_umbrella_from_base");
  });
});
