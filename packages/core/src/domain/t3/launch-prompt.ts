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
import {
  formatChildSessionSection,
  formatGitMetadataSection,
  formatStandingInstructionsSection,
} from "./launch-instructions";

const T3_LAUNCH_TITLE_MAX = 512;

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

function formatChecklistSection(checklist: Task["checklist"]): string | undefined {
  if (!checklist || checklist.length === 0) return undefined;
  const items = checklist.map((item, idx) => `${String(idx + 1)}. [${item.done ? "x" : " "}] ${item.text}`).join("\n");
  return `## Checklist\n\n${items}`;
}

/** The prior session's checkpoint and Git state, for a fresh follow-up session (#BIT-165). */
function formatPriorSessionSection({ checkpoint, priorGitMetadata }: BuildT3LaunchPromptInput): string | undefined {
  if (checkpoint) return formatCheckpointSnapshotSection(checkpoint, priorGitMetadata);
  const gitLines = priorGitMetadata ? formatPriorGitSummaryLines(priorGitMetadata) : [];
  return gitLines.length > 0 ? ["## Prior Session Git State", "", ...gitLines].join("\n") : undefined;
}

function formatRecentCommentsSection(comments: readonly Comment[] = []): string | undefined {
  if (comments.length === 0) return undefined;
  const formatted = comments
    .slice(-T3_PROMPT_COMMENTS_LIMIT)
    .map((c) => `- **${c.author ?? c.authorType}** (${c.createdAt}): ${c.body.trim()}`)
    .join("\n");
  return `## Recent Comments\n\n${formatted}`;
}

function formatFollowUpSection(
  code: string,
  followUpComment: BuildT3LaunchPromptInput["followUpComment"],
): string | undefined {
  if (!followUpComment) return undefined;
  const attachmentContext = formatT3CommentAttachmentContext(followUpComment.body, followUpComment.attachments);
  return [
    "## Follow-Up Instruction (Fresh T3 Session)",
    "",
    `This is a fresh T3 session continuing ${code} after the previous thread was settled. Follow this instruction from **${followUpComment.author}**:`,
    "",
    followUpComment.body.trim(),
    ...(attachmentContext ? ["", attachmentContext] : []),
  ].join("\n");
}

function formatUmbrellaSection(code: string, input: BuildT3LaunchPromptInput): string | undefined {
  const parentCode = input.parentTaskCode?.trim();
  if (!parentCode) return undefined;
  const { childBranch, declaredTouches } = input;
  return formatChildSessionSection({ code, parentCode, childBranch, declaredTouches });
}

function resolvePromptCode({ taskCode, code, task }: BuildT3LaunchPromptInput): string {
  return (taskCode ?? code ?? "").trim() || task.id;
}

/**
 * Formats the thread title, idempotency key (`clientRequestId`), and initial prompt
 * with standing Bitig MCP instructions for launching a T3 thread on a task.
 */
export function buildT3LaunchPrompt(input: BuildT3LaunchPromptInput): BuiltT3LaunchPrompt {
  const { gitMetadataRunId, task, attachments = [], umbrellaAttachments = [], approvalGates = [] } = input;
  const code = resolvePromptCode(input);
  const { taskSection, umbrellaSection } = formatLaunchPromptAttachmentSections({
    taskAttachments: attachments,
    umbrellaAttachments,
    umbrellaTaskCode: input.umbrellaTaskCode ?? input.parentTaskCode,
  });
  const description = task.description.trim();
  const sections = [
    `# ${code}: ${task.title}`,
    gitMetadataRunId && formatGitMetadataSection(code, gitMetadataRunId),
    description && `## Description\n\n${description}`,
    formatChecklistSection(task.checklist),
    taskSection,
    formatPriorSessionSection(input),
    formatRecentCommentsSection(input.comments),
    formatFollowUpSection(code, input.followUpComment),
    formatUmbrellaSection(code, input),
    umbrellaSection,
    formatApprovalGatesSection(approvalGates, code),
    formatStandingInstructionsSection(code),
  ];

  return {
    title: `${code} ${task.title}`.slice(0, T3_LAUNCH_TITLE_MAX),
    clientRequestId: (input.clientRequestId ?? "").trim() || code,
    prompt: sections.filter(Boolean).join("\n\n"),
  };
}
