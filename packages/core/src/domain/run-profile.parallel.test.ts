import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_PARALLEL_CHILDREN, pickParallelBatch, type ParallelBatchCandidate } from "../index";

describe("pickParallelBatch", () => {
  const SERIAL_PATHS = [
    "packages/storage-d1/migrations/**",
    "packages/storage-d1/src/test-schema.sql",
    "pnpm-lock.yaml",
  ];

  it("picks independent, approved, unblocked tasks up to cap and skips overlapping or gated tasks", () => {
    const candidates: ParallelBatchCandidate[] = [
      {
        id: "t1",
        code: "BIT-201",
        touches: ["packages/core/src/domain/run-profile.ts"],
      },
      {
        id: "t2",
        code: "BIT-202",
        pendingApproval: true,
        touches: ["apps/cli/src/**"],
      },
      {
        id: "t3",
        code: "BIT-203",
        blockedBy: ["BIT-200"],
        touches: ["apps/mcp/src/**"],
      },
      {
        id: "t4",
        code: "BIT-204",
        // Overlaps t1
        touches: ["packages/core/src/**"],
      },
      {
        id: "t5",
        code: "BIT-205",
        touches: ["apps/worker/src/router.ts"],
      },
      {
        id: "t6",
        code: "BIT-206",
        touches: ["apps/web/src/components/**"],
      },
      {
        id: "t7",
        code: "BIT-207",
        touches: ["docs/**"],
      },
    ];

    const result = pickParallelBatch(candidates, {
      cap: DEFAULT_MAX_PARALLEL_CHILDREN,
      serialPaths: SERIAL_PATHS,
    });

    expect(result.picked.map((t) => t.code)).toEqual(["BIT-201", "BIT-205", "BIT-206"]);
    expect(result.skipped.map((s) => ({ code: s.code, reason: s.reason, blockingTask: s.blockingTask }))).toEqual([
      { code: "BIT-202", reason: "unapproved", blockingTask: undefined },
      { code: "BIT-203", reason: "blocked", blockingTask: "BIT-200" },
      { code: "BIT-204", reason: "overlaps_picked", blockingTask: "BIT-201" },
      { code: "BIT-207", reason: "cap_reached", blockingTask: undefined },
    ]);
  });

  it("does not pick tasks with no touches, serial paths, or parallelSafe=false alongside others", () => {
    const candidates: ParallelBatchCandidate[] = [
      { id: "t1", code: "BIT-301", touches: ["packages/core/**"] },
      { id: "t2", code: "BIT-302", touches: [] }, // no touches
      { id: "t3", code: "BIT-303", touches: ["packages/storage-d1/migrations/0015_levels.sql"] }, // serial path
      { id: "t4", code: "BIT-304", touches: ["apps/web/**"], parallelSafe: false }, // not parallelSafe
      { id: "t5", code: "BIT-305", touches: ["apps/worker/**"] },
    ];

    const result = pickParallelBatch(candidates, {
      cap: 3,
      serialPaths: SERIAL_PATHS,
    });

    expect(result.picked.map((t) => t.code)).toEqual(["BIT-301", "BIT-305"]);
    expect(result.skipped.map((s) => ({ code: s.code, reason: s.reason }))).toEqual([
      { code: "BIT-302", reason: "no_touches" },
      { code: "BIT-303", reason: "touches_serial_path" },
      { code: "BIT-304", reason: "not_parallel_safe" },
    ]);
  });

  it("allows a task with no touches or a serial path to run alone when nothing else is running or picked", () => {
    const noTouchesFirst: ParallelBatchCandidate[] = [
      { id: "t1", code: "BIT-401" }, // no touches -> picked alone
      { id: "t2", code: "BIT-402", touches: ["packages/core/**"] },
    ];

    const r1 = pickParallelBatch(noTouchesFirst, { serialPaths: SERIAL_PATHS });
    expect(r1.picked.map((t) => t.code)).toEqual(["BIT-401"]);
    expect(r1.skipped).toEqual([
      expect.objectContaining({
        code: "BIT-402",
        reason: "no_touches",
        blockingTask: "BIT-401",
      }),
    ]);

    const serialFirst: ParallelBatchCandidate[] = [
      { id: "t1", code: "BIT-403", touches: ["packages/storage-d1/migrations/0015.sql"] },
      { id: "t2", code: "BIT-404", touches: ["packages/core/**"] },
    ];

    const r2 = pickParallelBatch(serialFirst, { serialPaths: SERIAL_PATHS });
    expect(r2.picked.map((t) => t.code)).toEqual(["BIT-403"]);
    expect(r2.skipped).toEqual([
      expect.objectContaining({
        code: "BIT-404",
        reason: "touches_serial_path",
        blockingTask: "BIT-403",
        blockingPath: "packages/storage-d1/migrations/**",
      }),
    ]);
  });

  it("accounts for currently running tasks (cap, path overlaps, and running solo tasks)", () => {
    const candidates: ParallelBatchCandidate[] = [
      { id: "t1", code: "BIT-501", touches: ["packages/core/src/**"] }, // overlaps running BIT-500
      { id: "t2", code: "BIT-502", touches: ["apps/web/src/**"] }, // ok
      { id: "t3", code: "BIT-503", touches: ["apps/cli/src/**"] }, // hits cap (1 running + 1 picked = 2)
    ];

    const withRunning = pickParallelBatch(candidates, {
      running: [{ id: "r1", code: "BIT-500", touches: ["packages/core/**"] }],
      cap: 2,
      serialPaths: SERIAL_PATHS,
    });

    expect(withRunning.picked.map((t) => t.code)).toEqual(["BIT-502"]);
    expect(withRunning.skipped.map((s) => ({ code: s.code, reason: s.reason, blockingTask: s.blockingTask }))).toEqual([
      { code: "BIT-501", reason: "overlaps_running", blockingTask: "BIT-500" },
      { code: "BIT-503", reason: "cap_reached", blockingTask: undefined },
    ]);

    // If a currently running task has no touches, nothing else can start alongside it
    const withSoloRunning = pickParallelBatch(candidates, {
      running: [{ id: "r-solo", code: "BIT-SOLO", touches: [] }],
      cap: 3,
      serialPaths: SERIAL_PATHS,
    });
    expect(withSoloRunning.picked).toEqual([]);
    expect(withSoloRunning.skipped.every((s) => s.reason === "running_solo_sibling" && s.blockingTask === "BIT-SOLO")).toBe(
      true,
    );
  });
});

