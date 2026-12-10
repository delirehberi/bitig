import { describe, expect, it } from "vitest";
import { buildT3LaunchPrompt } from "./t3";
import type { Checkpoint, Comment, Task } from "./types";

describe("buildT3LaunchPrompt", () => {
  const sampleTask: Task = {
    id: "0196ed60-0000-7000-8000-000000000001",
    projectId: "0196ed60-0000-7000-8000-000000000002",
    title: "Add OAuth client",
    description: "Connect Worker to T3 MCP.",
    status: "todo",
    isPublic: false,
    checklist: [
      { text: "Spike client", done: true },
      { text: "Store encrypted token", done: false },
    ],
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:00:00.000Z",
  };

  const sampleComments: Comment[] = [
    {
      id: "0196ed60-0000-7000-8000-000000000010",
      taskId: sampleTask.id,
      body: "Use AES-256-GCM.",
      authorType: "human",
      author: "emre",
      createdAt: "2026-11-01T11:00:00.000Z",
    },
  ];

  it("includes task code, title, description, checklist, comments, and standing instructions", () => {
    const built = buildT3LaunchPrompt({
      task: sampleTask,
      taskCode: "BIT-107",
      comments: sampleComments,
      gitMetadataRunId: "0196ed60-0000-7000-8000-000000000099",
    });
    expect(built.title).toBe("BIT-107 Add OAuth client");
    expect(built.prompt).toContain("report_t3_git_metadata");
    expect(built.prompt).toContain('runId "0196ed60-0000-7000-8000-000000000099"');
    expect(built.prompt).toContain("omit threadId unless you know the exact T3 thread ID");
    expect(built.prompt).toContain("CODEX_THREAD_ID");
    expect(built.prompt).not.toContain("your current T3 threadId");
    expect(built.prompt).toContain("git diff HEAD --numstat");
    expect(built.prompt).toContain('git show --numstat --format="" HEAD');
    expect(built.clientRequestId).toBe("BIT-107");
    expect(built.prompt).toContain("# BIT-107: Add OAuth client");
    expect(built.prompt).toContain("Connect Worker to T3 MCP.");
    expect(built.prompt).toContain("1. [x] Spike client");
    expect(built.prompt).toContain("2. [ ] Store encrypted token");
    expect(built.prompt).toContain("Use AES-256-GCM.");
    expect(built.prompt).toContain("resume_from_checkpoint");
    expect(built.prompt).toContain("save_checkpoint");
    expect(built.prompt).toContain("needsHuman");
    expect(built.prompt).toContain(
      "Call `save_checkpoint` (or post a short progress comment if unavailable) after each checklist step and before any long exploration, so Bitig shows progress during long turns.",
    );
    expect(built.prompt).toContain("write the checklist, then continue");
    expect(built.prompt).toContain("do not pause or set `needsHuman` just to get the plan approved");
    expect(built.prompt).toContain("A missing checkpoint tool is never a reason to stop or to set `needsHuman`.");
    expect(built.prompt).toContain("If `resume_from_checkpoint` is available in this session");
    expect(built.prompt).toContain("Use Bitig MCP commands for task state, comments, and checkpoints");
    expect(built.prompt).toContain("Never call T3's `t3_thread_launch`");
    expect(built.prompt).toContain("fresh-session reply");
    expect(built.prompt).toContain("Use project commands only when they are needed to implement or verify");
    expect(built.prompt).toContain("run long commands in the foreground or mark background commands awaited");
    expect(built.prompt).toContain("post a comment on BIT-107 that states the exact question and current progress");
    expect(built.prompt).toContain('update_task({ id: "BIT-107", needsHuman: "<what you need>" })');
    expect(built.prompt).toContain("Stop the run without polling or waiting for a reply");
    expect(built.prompt).toContain(
      "Before ending any turn, the task must be in exactly one of: `done` (`complete_task`), waiting on a person (`needsHuman` set), or waiting on child sessions. Asking a question only in the T3 reply is not enough.",
    );
    expect(built.prompt).toContain(
      "Before every final response in T3, report git metadata via `report_t3_git_metadata` and post that same substantive response as a comment on BIT-107",
    );
    expect(built.prompt).toContain("completion, partial progress, failure, and blocked work");
    expect(built.prompt).toContain("If Bitig MCP cannot post the comment, say so explicitly in the T3 response");
    expect(built.prompt).toContain(
      "report git metadata via `report_t3_git_metadata` and post the final comment first, then move the task to `done`",
    );
    expect(built.prompt).toContain(
      "Leave unfinished or unverified work `in_progress` with `needsHuman` set (unless waiting on child sessions).",
    );
    expect(built.prompt).toContain("complete_task");
    expect(built.prompt).toContain("Never move the task to `archived`");
    expect(built.prompt).toContain("Checklist items are steps of BIT-107, not separate tasks");
    expect(built.prompt).toContain('start_ready_children({ parentTaskId: "BIT-107" })');
    expect(built.prompt).toContain('start_t3_thread({ taskId: "<child-code>", parentTaskId: "BIT-107" })');
    expect(built.prompt).toContain("end your turn without polling");
    expect(built.prompt).not.toContain("## Umbrella Task");
    expect(built.prompt).not.toContain("## Attachments");
    expect(built.prompt).not.toContain("## Umbrella Task Attachments");
  });

  it("tells a child session which umbrella task started it (BIT-141)", () => {
    const built = buildT3LaunchPrompt({ task: sampleTask, taskCode: "BIT-108", parentTaskCode: "BIT-100" });
    expect(built.prompt).toContain("## Umbrella Task");
    expect(built.prompt).toContain("umbrella task BIT-100");
    expect(built.prompt).toContain("do not start, update, or complete BIT-100");
    expect(built.prompt).toContain('complete_task({ id: "BIT-108" })');
    expect(built.prompt).not.toContain("## Attachments");
    expect(built.prompt).not.toContain("## Umbrella Task Attachments");
  });

  it("includes task-only attachments in the launch prompt, inlining small text and hinting binaries (BIT-304)", () => {
    const built = buildT3LaunchPrompt({
      task: sampleTask,
      taskCode: "BIT-304",
      attachments: [
        {
          id: "att-plan-1",
          name: "plan.md",
          mimeType: "text/markdown",
          size: 31,
          textContent: "# Plan\nShip task attachments.\n",
        },
        {
          id: "att-img-1",
          name: "wireframe.png",
          mimeType: "image/png",
          size: 4096,
        },
      ],
    });
    expect(built.prompt).toContain("## Attachments");
    expect(built.prompt).toContain("### `plan.md` (`text/markdown`, 31 bytes, id: `att-plan-1`)");
    expect(built.prompt).toContain("```markdown\n# Plan\nShip task attachments.\n```");
    expect(built.prompt).toContain(
      '- `wireframe.png` (id: `att-img-1`, image/png, 4096 bytes) — inspect with `get_attachment({ id: "att-img-1" })`',
    );
    expect(built.prompt).not.toContain("## Umbrella Task Attachments");
  });

  it("includes umbrella task attachments for child tasks alongside task attachments (BIT-304)", () => {
    const built = buildT3LaunchPrompt({
      task: sampleTask,
      taskCode: "BIT-304",
      parentTaskCode: "BIT-305",
      attachments: [
        {
          id: "att-child-1",
          name: "notes.txt",
          mimeType: "text/plain",
          size: 16,
          textContent: "Child-only note.",
        },
      ],
      umbrellaAttachments: [
        {
          id: "att-umb-1",
          name: "umbrella-plan.md",
          mimeType: "text/markdown",
          size: 28,
          textContent: "# Umbrella Plan\nAll steps.\n",
        },
        {
          id: "att-umb-2",
          name: "spec.pdf",
          mimeType: "application/pdf",
          size: 12000,
        },
      ],
    });
    expect(built.prompt).toContain("## Attachments");
    expect(built.prompt).toContain("Child-only note.");
    expect(built.prompt).toContain("## Umbrella Task");
    expect(built.prompt).toContain("## Umbrella Task Attachments (BIT-305)");
    expect(built.prompt).toContain("```markdown\n# Umbrella Plan\nAll steps.\n```");
    expect(built.prompt).toContain(
      '- `spec.pdf` (id: `att-umb-2`, application/pdf, 12000 bytes) — inspect with `get_attachment({ id: "att-umb-2" })`',
    );
    expect(built.prompt.indexOf("## Umbrella Task\n")).toBeLessThan(
      built.prompt.indexOf("## Umbrella Task Attachments (BIT-305)"),
    );

    const standaloneChild = buildT3LaunchPrompt({
      task: sampleTask,
      taskCode: "BIT-304",
      umbrellaTaskCode: "BIT-305",
      umbrellaAttachments: [
        {
          id: "att-umb-1",
          name: "umbrella-plan.md",
          mimeType: "text/markdown",
          size: 28,
          textContent: "# Umbrella Plan\nAll steps.\n",
        },
      ],
    });
    expect(standaloneChild.prompt).not.toContain("## Umbrella Task\n");
    expect(standaloneChild.prompt).toContain("## Umbrella Task Attachments (BIT-305)");
    expect(standaloneChild.prompt).toContain("# Umbrella Plan");
  });

  it("embeds the latest checkpoint snapshot, prior Git state, follow-up instruction, and custom clientRequestId for a fresh session (BIT-165)", () => {
    const checkpoint: Checkpoint = {
      id: "0196ed60-0000-7000-8000-000000000088",
      taskId: sampleTask.id,
      stepIndex: 3,
      status: "IN_PROGRESS",
      stateSnapshot: {
        summary: "Implemented OAuth client and encrypted storage.",
        modifiedArtifacts: ["apps/worker/src/t3/client.ts", "packages/storage-d1/src/t3-store.ts"],
        decisionsMade: ["Used PKCE S256", "AES-256-GCM encryption"],
        nextStepInstructions: "Add Worker route tests for token refresh.",
      },
      createdAt: "2026-11-01T12:00:00.000Z",
    };
    const built = buildT3LaunchPrompt({
      task: sampleTask,
      taskCode: "BIT-107",
      comments: sampleComments,
      checkpoint,
      priorGitMetadata: {
        branch: "feature/bit-107",
        headSha: "1234567" + "0".repeat(33),
        diffStat: { filesChanged: 4, insertions: 120, deletions: 15 },
        pullRequestUrls: ["https://github.com/example/bitig/pull/42"],
      },
      followUpComment: {
        author: "emre",
        body: "Please also handle expired state tokens gracefully.",
      },
      clientRequestId: "BIT-107:run-fresh-1",
    });

    expect(built.clientRequestId).toBe("BIT-107:run-fresh-1");
    expect(built.prompt).toContain("## Latest Checkpoint (from prior session)");
    expect(built.prompt).toContain("- **Step:** 3 (IN_PROGRESS)");
    expect(built.prompt).toContain("- **Summary:** Implemented OAuth client and encrypted storage.");
    expect(built.prompt).toContain(
      "- **Modified Artifacts:** apps/worker/src/t3/client.ts, packages/storage-d1/src/t3-store.ts",
    );
    expect(built.prompt).toContain("- **Decisions Made:** Used PKCE S256; AES-256-GCM encryption");
    expect(built.prompt).toContain("- **Next Step Instructions:** Add Worker route tests for token refresh.");
    expect(built.prompt).toContain(
      "- **Prior Git State:** branch `feature/bit-107` · commit `1234567` · 4 files changed (+120 / -15) · PRs: https://github.com/example/bitig/pull/42",
    );
    expect(built.prompt).toContain("## Follow-Up Instruction (Fresh T3 Session)");
    expect(built.prompt).toContain("Follow this instruction from **emre**:");
    expect(built.prompt).toContain("Please also handle expired state tokens gracefully.");
  });
});
