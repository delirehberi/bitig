import { describe, expect, it } from "vitest";
import {
  isActiveAgentRunState,
  AgentRunSchema,
  T3_HANDBACK_CHECKLIST_MAX,
  buildT3SubagentBatchHandbackComment,
  buildT3SubagentBatchHandbackPrompt,
  buildT3SubagentCompletedComment,
  buildT3SubagentCompletedPrompt,
  buildT3SubagentEndedComment,
  buildT3SubagentEndedPrompt,
  buildT3SubagentStartedComment,
} from "./t3";
import type { Checkpoint, Comment, Task } from "./types";

describe("T3 subagent handback (BIT-141, BIT-189)", () => {
  const child: Task = {
    id: "0196ed60-0000-7000-8000-000000000021",
    projectId: "0196ed60-0000-7000-8000-000000000002",
    title: "Store encrypted token",
    description: "",
    status: "done",
    isPublic: false,
    checklist: [
      { text: "Encrypt", done: true },
      { text: "Persist", done: false },
    ],
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
  };
  const checkpoint: Checkpoint = {
    id: "0196ed60-0000-7000-8000-000000000022",
    taskId: child.id,
    stepIndex: 2,
    status: "COMPLETED",
    stateSnapshot: {
      summary: "Tokens are stored encrypted.",
      modifiedArtifacts: ["src/crypto.ts", "src/store.ts"],
      decisionsMade: ["AES-256-GCM"],
      nextStepInstructions: "None",
    },
    createdAt: "2026-11-01T12:00:00.000Z",
  };
  const finalComment: Comment = {
    id: "0196ed60-0000-7000-8000-000000000023",
    taskId: child.id,
    body: "Done and verified with make check.",
    authorType: "agent",
    author: "claude",
    createdAt: "2026-11-01T12:30:00.000Z",
  };
  const input = { parentLabel: "BIT-100", childLabel: "BIT-108", child, checkpoint, finalComment };

  it("treats waiting_subagent as an active state and stores parent and child links on a run", () => {
    expect(isActiveAgentRunState("waiting_subagent")).toBe(true);
    const run = AgentRunSchema.parse({
      id: "0196ed60-0000-7000-8000-000000000030",
      taskId: child.id,
      t3ProjectId: "t3-proj",
      threadId: "thread-1",
      state: "waiting_subagent",
      parentTaskId: "0196ed60-0000-7000-8000-000000000031",
      waitingForTaskId: "0196ed60-0000-7000-8000-000000000032",
      startedAt: "2026-11-01T10:00:00.000Z",
      updatedAt: "2026-11-01T10:00:00.000Z",
    });
    expect(run.waitingForTaskId).toBe("0196ed60-0000-7000-8000-000000000032");
    expect(() => AgentRunSchema.parse({ ...run, waitingForTaskId: "TAS-2" })).toThrow();
  });

  it("names the child and its thread in the started comment", () => {
    const body = buildT3SubagentStartedComment({
      childLabel: "BIT-108",
      childTitle: "Store encrypted token",
      link: "https://t3.example/threads/t-2",
    });
    expect(body).toContain('#BIT-108 "Store encrypted token"');
    expect(body).toContain("(https://t3.example/threads/t-2)");
    expect(buildT3SubagentStartedComment({ childLabel: "BIT-108", childTitle: "x" })).not.toContain("T3 thread]");
  });

  it("hands back status, checklist, checkpoint, and the final comment", () => {
    const comment = buildT3SubagentCompletedComment(input);
    const prompt = buildT3SubagentCompletedPrompt(input);
    for (const text of [comment, prompt]) {
      expect(text).toContain("Status: done");
      expect(text).toContain("Checklist: 1/2 done");
      expect(text).toContain("  - [ ] Persist");
      expect(text).toContain("Latest checkpoint (step 2): Tokens are stored encrypted.");
      expect(text).toContain("Modified: src/crypto.ts, src/store.ts");
      expect(text).toContain("Decisions: AES-256-GCM");
      expect(text).toContain("Final comment from claude:\n\nDone and verified with make check.");
    }
    expect(prompt).toContain("Child task BIT-108 that you started from BIT-100 is done.");
    expect(prompt).toContain('resume_from_checkpoint({ taskId: "BIT-100" })');
  });

  it("omits missing checkpoint and comment, and bounds long checklists", () => {
    const many = Array.from({ length: T3_HANDBACK_CHECKLIST_MAX + 5 }, (_, i) => ({
      text: `Item ${String(i)}`,
      done: true,
    }));
    const prompt = buildT3SubagentCompletedPrompt({
      parentLabel: "BIT-100",
      childLabel: "BIT-108",
      child: { ...child, checklist: many },
    });
    expect(prompt).not.toContain("Latest checkpoint");
    expect(prompt).not.toContain("Final comment");
    expect(prompt).toContain("…and 5 more");
    expect(prompt).not.toContain(`Item ${String(T3_HANDBACK_CHECKLIST_MAX)}\n`);
  });

  it("tells the umbrella session when a child session fails, stops, or sets needsHuman", () => {
    const ended = {
      ...input,
      child: { ...child, status: "in_progress" as const },
      state: "failed" as const,
      stopReason: "Usage limit",
    };
    expect(buildT3SubagentEndedComment(ended)).toContain(
      "The T3 session of child task #BIT-108 failed before the task was done. Reason: Usage limit",
    );
    const prompt = buildT3SubagentEndedPrompt(ended);
    expect(prompt).toContain("You started it from BIT-100.");
    expect(prompt).toContain('start_t3_thread({ taskId: "BIT-108", parentTaskId: "BIT-100" })');

    const needsHumanChild = {
      ...input,
      child: { ...child, status: "in_progress" as const, needsHuman: "Need staging API credentials" },
      state: "needs_human" as const,
    };
    expect(buildT3SubagentEndedComment(needsHumanChild)).toContain(
      "Child task #BIT-108 is waiting on a person (needs_human) before the task was done. Needs human: Need staging API credentials",
    );
    expect(buildT3SubagentEndedPrompt(needsHumanChild)).toContain("- Needs human: Need staging API credentials");
  });

  it("formats a multi-child batch handback with mixed results, branch, head commit, and diff stat (BIT-189)", () => {
    const shaA = "a".repeat(40);
    const shaB = "b".repeat(40);
    const batchInput = {
      parentLabel: "BIT-100",
      children: [
        {
          childLabel: "BIT-108",
          child,
          state: "done" as const,
          checkpoint,
          finalComment,
          gitMetadata: {
            branch: "feat/bit-108",
            headSha: shaA,
            diffStat: { filesChanged: 3, insertions: 85, deletions: 12 },
          },
        },
        {
          childLabel: "BIT-109",
          child: {
            ...child,
            id: "0196ed60-0000-7000-8000-000000000024",
            title: "Add webhook verifier",
            status: "in_progress" as const,
            needsHuman: "Confirm HMAC header name",
          },
          state: "needs_human" as const,
          gitMetadata: {
            branch: "feat/bit-109",
            headSha: shaB,
            diffStat: { filesChanged: 1, insertions: 20, deletions: 0 },
          },
        },
      ],
    };

    const batchComment = buildT3SubagentBatchHandbackComment(batchInput);
    const batchPrompt = buildT3SubagentBatchHandbackPrompt(batchInput);
    for (const text of [batchComment, batchPrompt]) {
      expect(text).toContain("### #BIT-108: Store encrypted token (done)");
      expect(text).toContain("- Result: done");
      expect(text).toContain("- Branch: `feat/bit-108`");
      expect(text).toContain(`- Head commit: \`${shaA}\``);
      expect(text).toContain("- Diff stat: 3 files changed (+85 / -12)");
      expect(text).toContain("### #BIT-109: Add webhook verifier (needs_human)");
      expect(text).toContain("- Result: needs_human");
      expect(text).toContain("- Needs human: Confirm HMAC header name");
      expect(text).toContain("- Branch: `feat/bit-109`");
      expect(text).toContain(`- Head commit: \`${shaB}\``);
      expect(text).toContain("- Diff stat: 1 files changed (+20 / -0)");
    }
    expect(batchPrompt).toContain(
      "All 2 child tasks in the batch you started from BIT-100 have ended: BIT-108 (done), BIT-109 (needs_human).",
    );
    expect(batchPrompt).toContain('start_ready_children({ parentTaskId: "BIT-100" })');

    // Single-child batch delegates to the single-child builders unchanged
    const firstBatchChild = batchInput.children[0];
    if (!firstBatchChild) throw new Error("Expected first batch child");
    expect(
      buildT3SubagentBatchHandbackPrompt({
        parentLabel: "BIT-100",
        children: [firstBatchChild],
      }),
    ).toBe(
      buildT3SubagentCompletedPrompt({
        ...firstBatchChild,
        parentLabel: "BIT-100",
      }),
    );
  });
});
