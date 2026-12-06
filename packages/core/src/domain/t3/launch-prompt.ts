import type { Checkpoint, Comment, Task } from "../types";
import {
  formatLaunchPromptAttachmentSections,
  formatT3CommentAttachmentContext,
  type PromptAttachment,
  type T3CommentAttachmentInfo,
} from "../attachments";
import { type ApprovalGate, formatApprovalGatesSection } from "../approval-gates";
import { T3_PROMPT_COMMENTS_LIMIT } from "./constants";
import { T3_SHORT_SHA_LENGTH, type T3GitMetadata } from "./git";
import { T3_HANDBACK_TEXT_MAX } from "./handback-context";
import { truncateText } from "./text";

export interface BuildT3LaunchPromptInput {
  readonly gitMetadataRunId?: string | undefined;
  readonly task: Task;
  readonly taskCode?: string | undefined;
  readonly code?: string | undefined;
  readonly projectName?: string | undefined;
  readonly comments?: readonly Comment[] | undefined;
  /** Attachments on the task itself (small text inlined; others listed with `get_attachment`, #BIT-304). */
  readonly attachments?: readonly PromptAttachment[] | undefined;
  /** Umbrella/parent task attachments included for child tasks (#BIT-304). */
  readonly umbrellaAttachments?: readonly PromptAttachment[] | undefined;
  /** Umbrella task code for labeling umbrella attachments when not already implied by `parentTaskCode` (#BIT-304). */
  readonly umbrellaTaskCode?: string | undefined;
  /** Set when an umbrella task's session started this task as a child session (#BIT-141). */
  readonly parentTaskCode?: string | undefined;
  /** Branch created for a child session from the umbrella's worktree (e.g. `bitig/<child-code>`, #BIT-190). */
  readonly childBranch?: string | undefined;
  /** Declared path globs (`touches`) from the child task's run profile (#BIT-190). */
  readonly declaredTouches?: readonly string[] | undefined;
  /** Latest checkpoint snapshot to seed a fresh follow-up session (#BIT-165). */
  readonly checkpoint?: Checkpoint | null | undefined;
  /** Prior run's Git branch/commit/diff/PR summary when relaunching in a fresh session (#BIT-165). */
  readonly priorGitMetadata?: T3GitMetadata | undefined;
  /** The person's follow-up instruction that triggered a fresh session (#BIT-165). */
  readonly followUpComment?:
    | {
        readonly author: string;
        readonly body: string;
        readonly attachments?: readonly T3CommentAttachmentInfo[] | undefined;
      }
    | undefined;
  /** Override `clientRequestId` so a relaunched thread gets a distinct idempotency key (#BIT-165). */
  readonly clientRequestId?: string | undefined;
  /** Approval gates on for the task; the agent asks with `request_approval` before such actions (#BIT-288). */
  readonly approvalGates?: readonly ApprovalGate[] | undefined;
}

export interface BuiltT3LaunchPrompt {
  readonly title: string;
  readonly clientRequestId: string;
  readonly prompt: string;
}

function formatPriorGitSummaryLines(git: T3GitMetadata): string[] {
  const parts: string[] = [];
  if (git.branch) {
    parts.push(`branch \`${git.branch}\``);
  }
  if (git.headSha) {
    parts.push(`commit \`${git.headSha.slice(0, T3_SHORT_SHA_LENGTH)}\``);
  }
  if (git.diffStat) {
    parts.push(
      `${String(git.diffStat.filesChanged)} files changed (+${String(git.diffStat.insertions)} / -${String(git.diffStat.deletions)})`,
    );
  }
  if (git.pullRequestUrls && git.pullRequestUrls.length > 0) {
    parts.push(`PRs: ${git.pullRequestUrls.join(", ")}`);
  }
  return parts.length > 0 ? [`- **Prior Git State:** ${parts.join(" · ")}`] : [];
}

function formatCheckpointSnapshotSection(checkpoint: Checkpoint, priorGitMetadata?: T3GitMetadata): string {
  const { stateSnapshot } = checkpoint;
  const lines: string[] = [
    "## Latest Checkpoint (from prior session)",
    "",
    `- **Step:** ${String(checkpoint.stepIndex)} (${checkpoint.status})`,
    `- **Summary:** ${truncateText(stateSnapshot.summary, T3_HANDBACK_TEXT_MAX)}`,
  ];
  if (stateSnapshot.modifiedArtifacts.length > 0) {
    lines.push(
      `- **Modified Artifacts:** ${truncateText(stateSnapshot.modifiedArtifacts.join(", "), T3_HANDBACK_TEXT_MAX)}`,
    );
  }
  if (stateSnapshot.decisionsMade.length > 0) {
    lines.push(`- **Decisions Made:** ${truncateText(stateSnapshot.decisionsMade.join("; "), T3_HANDBACK_TEXT_MAX)}`);
  }
  if (stateSnapshot.nextStepInstructions.trim().length > 0) {
    lines.push(
      `- **Next Step Instructions:** ${truncateText(stateSnapshot.nextStepInstructions, T3_HANDBACK_TEXT_MAX)}`,
    );
  }
  if (priorGitMetadata) {
    lines.push(...formatPriorGitSummaryLines(priorGitMetadata));
  }
  return lines.join("\n");
}

/**
 * Formats the thread title, idempotency key (`clientRequestId`), and initial prompt
 * with standing Bitig MCP instructions for launching a T3 thread on a task.
 */
export function buildT3LaunchPrompt({
  gitMetadataRunId,
  task,
  taskCode,
  code: codeAlias,
  comments = [],
  attachments = [],
  umbrellaAttachments = [],
  umbrellaTaskCode,
  parentTaskCode,
  childBranch,
  declaredTouches,
  checkpoint,
  priorGitMetadata,
  followUpComment,
  clientRequestId,
  approvalGates = [],
}: BuildT3LaunchPromptInput): BuiltT3LaunchPrompt {
  const code = (taskCode ?? codeAlias ?? "").trim() || task.id;
  const title = `${code} ${task.title}`.slice(0, 512);
  const sections: string[] = [`# ${code}: ${task.title}`];
  const { taskSection: taskAttachmentsSection, umbrellaSection: umbrellaAttachmentsSection } =
    formatLaunchPromptAttachmentSections({
      taskAttachments: attachments,
      umbrellaAttachments,
      umbrellaTaskCode: umbrellaTaskCode ?? parentTaskCode,
    });
  if (gitMetadataRunId) {
    sections.push(
      `## Git metadata reporting\n\nBefore every final response (whether completing the task, pausing for human input, or replying to a follow-up comment) and before calling complete_task, call report_t3_git_metadata with taskId "${code}", runId "${gitMetadataRunId}", and metadata (omit threadId unless you know the exact T3 thread ID — never substitute a provider-local thread or conversation ID such as CODEX_THREAD_ID). Read branch with git branch --show-current (if you merged the branch into master or main and detached the worktree, report that target branch instead of null), headSha with git rev-parse HEAD, worktreePath with git rev-parse --show-toplevel, dirty as true when git status --porcelain --untracked-files=no is non-empty or false when clean, changedPaths with git diff --name-only HEAD (or git show --name-only --format="" HEAD when already committed), and diffStat with git diff HEAD --numstat when uncommitted tracked changes exist, or git show --numstat --format="" HEAD when your changes are already committed (exclude untracked files; count binary files but not binary lines). diffStat is { filesChanged, insertions, deletions }. Include known HTTP(S) pullRequestUrls. Omit unknown fields, use null to clear branch/headSha/worktreePath/dirty/changedPaths/diffStat, and [] for a known empty PR list. Never guess values or substitute another run's identity. If reporting fails, mention it in your final task comment.`,
    );
  }

  if (task.description.trim().length > 0) {
    sections.push(`## Description\n\n${task.description.trim()}`);
  }

  if (task.checklist && task.checklist.length > 0) {
    const items = task.checklist
      .map((item, idx) => `${String(idx + 1)}. [${item.done ? "x" : " "}] ${item.text}`)
      .join("\n");
    sections.push(`## Checklist\n\n${items}`);
  }

  if (taskAttachmentsSection) {
    sections.push(taskAttachmentsSection);
  }

  if (checkpoint) {
    sections.push(formatCheckpointSnapshotSection(checkpoint, priorGitMetadata));
  } else if (priorGitMetadata) {
    const gitLines = formatPriorGitSummaryLines(priorGitMetadata);
    if (gitLines.length > 0) {
      sections.push(["## Prior Session Git State", "", ...gitLines].join("\n"));
    }
  }

  if (comments.length > 0) {
    const recent = comments.slice(-T3_PROMPT_COMMENTS_LIMIT);
    const formatted = recent
      .map((c) => {
        const who = c.author ?? c.authorType;
        return `- **${who}** (${c.createdAt}): ${c.body.trim()}`;
      })
      .join("\n");
    sections.push(`## Recent Comments\n\n${formatted}`);
  }

  if (followUpComment) {
    const attachmentContext = formatT3CommentAttachmentContext(
      followUpComment.body,
      followUpComment.attachments,
    );
    sections.push(
      [
        "## Follow-Up Instruction (Fresh T3 Session)",
        "",
        `This is a fresh T3 session continuing ${code} after the previous thread was settled. Follow this instruction from **${followUpComment.author}**:`,
        "",
        followUpComment.body.trim(),
        ...(attachmentContext ? ["", attachmentContext] : []),
      ].join("\n"),
    );
  }

  const parentCode = parentTaskCode?.trim();
  if (parentCode) {
    const resolvedChildBranch = (childBranch ?? "").trim() || `bitig/${code}`;
    const touchesInstruction =
      declaredTouches && declaredTouches.length > 0
        ? `- Stay inside your declared paths (${declaredTouches.map((p) => `\`${p}\``).join(", ")}) and say so in a comment on ${code} if you had to leave them.`
        : `- Stay inside your declared paths (\`touches\`) and say so in a comment on ${code} if you had to leave them.`;
    sections.push(
      [
        "## Umbrella Task",
        "",
        `This session was started from the T3 session of umbrella task ${parentCode}. Work only on ${code}; do not start, update, or complete ${parentCode}.`,
        `- Work only in your own worktree and on your own branch (\`${resolvedChildBranch}\`, branched from ${parentCode}'s worktree). Do not touch ${parentCode}'s worktree.`,
        touchesInstruction,
        `- Commit your changes on \`${resolvedChildBranch}\`. Do not merge and do not open a pull request (${parentCode} merges child branches and opens one pull request from its integration branch).`,
        `- Report git metadata via \`report_t3_git_metadata\` (including \`branch\`, \`headSha\`, \`worktreePath\`, \`dirty: false\`, \`changedPaths\`, and \`diffStat\`), then when ${code} is finished and verified, post the final comment and call \`complete_task({ id: "${code}" })\`: Bitig then hands your final comment and latest checkpoint back to ${parentCode}'s session.`,
      ].join("\n"),
    );
  }

  if (umbrellaAttachmentsSection) {
    sections.push(umbrellaAttachmentsSection);
  }

  const gatesSection = formatApprovalGatesSection(approvalGates, code);
  if (gatesSection) {
    sections.push(gatesSection);
  }

  sections.push(
    [
      "## Standing Instructions (Bitig MCP)",
      `1. Call \`get_task({ id: "${code}" })\` first to inspect current state. If \`resume_from_checkpoint\` is available in this session, also call \`resume_from_checkpoint({ taskId: "${code}" })\` to load any prior checkpoint; if it is not available, continue from \`get_task\` and the task's comments.`,
      `2. Call \`save_checkpoint\` (or post a short progress comment if unavailable) after each checklist step and before any long exploration, so Bitig shows progress during long turns. Keep the run plan in the checklist: if it is empty, write it once with \`set_plan({ task: "${code}", steps: [...] })\`; if it already has steps, work against them. Mark each step \`set_plan_step({ task: "${code}", index, status: "doing" })\` when you start it (index is 1-based) and \`done\` when it is verified. A step you do not do gets \`skipped\` with a \`note\`. Never replace a checklist a person wrote: ask with \`needsHuman\` instead. When a check command gives its final result, record it once with \`report_checks({ task: "${code}", command, status, summary })\`. A missing checkpoint tool is never a reason to stop or to set \`needsHuman\`.`,
      `3. Call \`add_comment({ taskId: "${code}", body: ... })\` to record key findings, decisions, or verification output.`,
      "4. Use Bitig MCP commands for task state, comments, and checkpoints. Use project commands only when they are needed to implement or verify the task; run long commands in the foreground or mark background commands awaited so T3 keeps the run active until they finish, report command failures, and do not claim unverified work is complete.",
      `5. If you need a person's decision, approval, credentials, or clarification, post a comment on ${code} that states the exact question and current progress, then set \`needsHuman\` via \`update_task({ id: "${code}", needsHuman: "<what you need>" })\`. Stop the run without polling or waiting for a reply. On a later follow-up, read the person's comment and task state before continuing; clear \`needsHuman\` only after the request is resolved.`,
      `6. Before ending any turn, the task must be in exactly one of: \`done\` (\`complete_task\`), waiting on a person (\`needsHuman\` set), or waiting on child sessions. Asking a question only in the T3 reply is not enough. Before every final response in T3, report git metadata via \`report_t3_git_metadata\` and post that same substantive response as a comment on ${code} with the outcome, work done, verification, and any next action. Do this for completion, partial progress, failure, and blocked work; the comment in step 5 can satisfy this rule. If Bitig MCP cannot post the comment, say so explicitly in the T3 response.`,
      `7. When the work is finished and verified, report git metadata via \`report_t3_git_metadata\` and post the final comment first, then move the task to \`done\` via \`complete_task({ id: "${code}" })\`. Leave unfinished or unverified work \`in_progress\` with \`needsHuman\` set (unless waiting on child sessions).`,
      "8. Never move the task to `archived` — a human reviews `done` tasks and archives them.",
      `9. Checklist items are steps of ${code}, not separate tasks: do them in this session and never start child sessions for them. If ${code} is an umbrella over other Bitig tasks (tasks it mentions or that depend on it), work in your own worktree on integration branch \`bitig/${code}\`. Before starting children, commit your own work so the worktree has no uncommitted tracked changes and call \`report_t3_git_metadata\` with \`branch\`, \`headSha\`, \`worktreePath\`, and \`dirty: false\` (child launches are refused until the umbrella run has reported them and when uncommitted tracked changes exist). Then call \`start_ready_children({ parentTaskId: "${code}" })\` to start the next batch of approved, unblocked, non-overlapping child tasks in parallel (or \`start_t3_thread({ taskId: "<child-code>", parentTaskId: "${code}" })\` for a single child). Start a batch, then end your turn without polling: Bitig resumes this thread once all running children in the batch have finished with each child's result, branch, head commit, diff stat, and completion context. When resumed, merge each finished child branch (\`bitig/<child-code>\`) into \`bitig/${code}\` in task \`order\` (merging with care any child flagged for leaving its declared paths), resolve conflicts, run \`make check\`, call \`report_child_merge({ parentTaskId: "${code}", childTaskId: "<child-code>", mergedSha: "<sha>" })\`, and remove that child's worktree and branch (\`git worktree remove\` and \`git branch -d\`). A conflict you cannot resolve safely, or a failing \`make check\`, sets \`needsHuman\` on ${code}. Otherwise report updated git metadata on ${code} and start the next batch (whose children branch from the updated umbrella head). When all children are merged, open one pull request from \`bitig/${code}\` (nothing auto-merges to the default branch).`,
    ].join("\n"),
  );

  return {
    title,
    clientRequestId: (clientRequestId ?? "").trim() || code,
    prompt: sections.join("\n\n"),
  };
}
