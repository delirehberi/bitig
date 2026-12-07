import { describe, expect, it } from "vitest";
import { ReportT3GitMetadataInputSchema, T3GitMetadataSchema } from "./t3";

describe("Git metadata validation (BIT-162, BIT-194)", () => {
  it("accepts absent and cleared metadata, full hashes,zero diff counts, and optional threadId when runId is provided", () => {
    expect(T3GitMetadataSchema.parse({})).toEqual({});
    expect(T3GitMetadataSchema.parse({ branch: null, headSha: null, diffStat: null, pullRequestUrls: [] })).toEqual({
      branch: null,
      headSha: null,
      diffStat: null,
      pullRequestUrls: [],
    });
    expect(
      T3GitMetadataSchema.safeParse({
        headSha: "a".repeat(40),
        diffStat: { filesChanged: 0, insertions: 0, deletions: 0 },
      }).success,
    ).toBe(true);
    expect(T3GitMetadataSchema.safeParse({ headSha: "a".repeat(64) }).success).toBe(true);
    expect(
      ReportT3GitMetadataInputSchema.parse({
        taskId: "BIT-194",
        runId: "0196ed60-0000-7000-8000-000000000099",
        metadata: { branch: "bitig/BIT-194" },
      }),
    ).toEqual({
      taskId: "BIT-194",
      runId: "0196ed60-0000-7000-8000-000000000099",
      metadata: { branch: "bitig/BIT-194" },
    });
  });
  it.each([
    { headSha: "not-a-commit" },
    { branch: " " },
    { diffStat: { filesChanged: -1, insertions: 0, deletions: 0 } },
    { diffStat: { filesChanged: 1, insertions: 0.5, deletions: 0 } },
    { pullRequestUrls: ["javascript:alert(1)"] },
    { pullRequestUrls: ["file:///etc/passwd"] },
  ])("rejects invalid metadata %j", (metadata) => {
    expect(T3GitMetadataSchema.safeParse(metadata).success).toBe(false);
  });
});
