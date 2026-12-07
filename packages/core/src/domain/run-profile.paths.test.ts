import { describe, expect, it } from "vitest";
import { findOutOfBoundsPaths, findOverlappingPaths, normalizePathGlob, pathsOverlap } from "../index";

describe("pathsOverlap and glob matching", () => {
  it("normalizes path globs consistently", () => {
    expect(normalizePathGlob(" ./packages/core/src/ ")).toBe("packages/core/src");
    expect(normalizePathGlob("/apps\\worker//src/**")).toBe("apps/worker/src/**");
  });

  it("detects exact, directory-prefix, wildcard, and recursive glob overlaps", () => {
    // Exact match
    expect(pathsOverlap(["packages/core/src/index.ts"], ["packages/core/src/index.ts"])).toBe(true);
    // Disjoint sibling files
    expect(pathsOverlap(["packages/core/src/a.ts"], ["packages/core/src/b.ts"])).toBe(false);
    // Recursive ** glob vs nested file
    expect(pathsOverlap(["packages/core/**"], ["packages/core/src/domain/run-profile.ts"])).toBe(true);
    // Directory prefix without ** vs nested file
    expect(pathsOverlap(["packages/core/src"], ["packages/core/src/domain/run-profile.ts"])).toBe(true);
    // Disjoint package directories
    expect(pathsOverlap(["packages/core/**"], ["packages/storage-d1/**"])).toBe(false);
    // Single-segment wildcard intersection (`*.test.ts` vs `run-profile.*`)
    expect(
      pathsOverlap(["packages/core/src/domain/*.test.ts"], ["packages/core/src/domain/run-profile.*"]),
    ).toBe(true);
    // Non-overlapping extensions in same folder
    expect(
      pathsOverlap(["packages/core/src/domain/*.test.ts"], ["packages/core/src/domain/*.schema.json"]),
    ).toBe(false);
    // Mid-path ** intersection (`**/migrations/*.sql` vs `packages/storage-d1/migrations/0012_init.sql`)
    expect(
      pathsOverlap(["**/migrations/*.sql"], ["packages/storage-d1/migrations/0012_init.sql"]),
    ).toBe(true);
    // Brace expansion
    expect(
      pathsOverlap(["packages/{core,cli}/src/**"], ["packages/cli/src/commands/run.ts"]),
    ).toBe(true);
    expect(
      pathsOverlap(["packages/{core,cli}/src/**"], ["apps/worker/src/index.ts"]),
    ).toBe(false);
  });

  it("returns false for empty or nullish glob lists and exposes overlapping pair via findOverlappingPaths", () => {
    expect(pathsOverlap([], ["packages/core/**"])).toBe(false);
    expect(pathsOverlap(undefined, ["packages/core/**"])).toBe(false);
    expect(findOverlappingPaths(["apps/web/**"], ["packages/core/**", "apps/web/src/App.tsx"])).toEqual([
      "apps/web/**",
      "apps/web/src/App.tsx",
    ]);
  });
});

describe("findOutOfBoundsPaths (BIT-190)", () => {
  it("returns empty when declared touches or actual paths are empty, or when all paths match declared globs", () => {
    expect(findOutOfBoundsPaths(undefined, ["packages/core/src/index.ts"])).toEqual([]);
    expect(findOutOfBoundsPaths([], ["packages/core/src/index.ts"])).toEqual([]);
    expect(findOutOfBoundsPaths(["packages/core/**"], undefined)).toEqual([]);
    expect(findOutOfBoundsPaths(["packages/core/**"], [])).toEqual([]);
    expect(
      findOutOfBoundsPaths(
        ["packages/core/src/**", "apps/worker/src/t3/service.ts"],
        ["./packages/core/src/domain/t3.ts", "apps/worker/src/t3/service.ts"],
      ),
    ).toEqual([]);
  });

  it("returns deduplicated normalized paths that fall outside declared touches", () => {
    expect(
      findOutOfBoundsPaths(
        ["packages/core/src/**"],
        [
          "packages/core/src/domain/t3.ts",
          "apps/worker/src/t3/service.ts",
          "./apps/worker/src/t3/service.ts",
          "packages/mcp-tools/src/register.ts",
        ],
      ),
    ).toEqual(["apps/worker/src/t3/service.ts", "packages/mcp-tools/src/register.ts"]);
  });
});

