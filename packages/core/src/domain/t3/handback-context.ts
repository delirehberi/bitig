import type { Checkpoint, Comment, Task } from "../types";
import type { T3GitMetadata } from "./git";
import { T3_STOP_REASON_MAX } from "./live";
import { truncateText } from "./text";

/** Longest text taken from a child task's comment or checkpoint field in a handback (#BIT-141). */
export const T3_HANDBACK_TEXT_MAX = 4000;
/** Most checklist items listed in a handback; the rest are only counted (#BIT-141). */
export const T3_HANDBACK_CHECKLIST_MAX = 30;

export interface T3SubagentHandbackInput {
  /** Ticket code (or quoted title) of the umbrella task. */
  readonly parentLabel: string;
  /** Ticket code (or ID) of the child task. */
  readonly childLabel: string;
  readonly child: Task;
  /** The child's latest checkpoint, when it saved one. */
  readonly checkpoint?: Checkpoint | undefined;
  /** The child's latest agent comment, usually its final report. */
  readonly finalComment?: Comment | undefined;
  /** Reported git metadata from the child run (#BIT-189). */
  readonly gitMetadata?: T3GitMetadata | undefined;
  /** Declared path globs (`touches`) from the child task's run profile (#BIT-190). */
  readonly declaredTouches?: readonly string[] | undefined;
  /** Actual modified file paths that left the child's declared `touches` (#BIT-190). */
  readonly outOfBoundsPaths?: readonly string[] | undefined;
}

function formatChildGitHandbackLines(git: T3GitMetadata | undefined): string[] {
  if (!git) return [];
  const lines: string[] = [];
  if (git.branch) {
    lines.push(`- Branch: \`${git.branch}\``);
  }
  if (git.headSha) {
    lines.push(`- Head commit: \`${git.headSha}\``);
  }
  if (git.worktreePath) {
    lines.push(`- Worktree: \`${git.worktreePath}\``);
  }
  if (git.diffStat) {
    lines.push(
      `- Diff stat: ${String(git.diffStat.filesChanged)} files changed (+${String(git.diffStat.insertions)} / -${String(git.diffStat.deletions)})`,
    );
  }
  if (git.pullRequestUrls && git.pullRequestUrls.length > 0) {
    lines.push(`- Pull requests: ${git.pullRequestUrls.join(", ")}`);
  }
  return lines;
}

function formatPathList(paths: readonly string[]): string {
  return paths.map((path) => `\`${path}\``).join(", ");
}

function formatOutOfBoundsLines(input: T3SubagentHandbackInput): string[] {
  const { declaredTouches = [], outOfBoundsPaths = [] } = input;
  if (outOfBoundsPaths.length === 0) return [];
  const declaredInfo = declaredTouches.length > 0 ? ` (declared touches: ${formatPathList(declaredTouches)})` : "";
  return [`- Warning — left declared paths${declaredInfo}: ${formatPathList(outOfBoundsPaths)} — merge with care`];
}

function formatChecklistLines(checklist: NonNullable<Task["checklist"]>): string[] {
  if (checklist.length === 0) return [];
  const done = checklist.filter((item) => item.done).length;
  const hidden = checklist.length - T3_HANDBACK_CHECKLIST_MAX;
  return [
    `- Checklist: ${String(done)}/${String(checklist.length)} done`,
    ...checklist.slice(0, T3_HANDBACK_CHECKLIST_MAX).map((item) => `  - [${item.done ? "x" : " "}] ${item.text}`),
    ...(hidden > 0 ? [`  - …and ${String(hidden)} more`] : []),
  ];
}

function formatCheckpointLines(checkpoint: Checkpoint | undefined): string[] {
  if (!checkpoint) return [];
  const { summary, modifiedArtifacts, decisionsMade } = checkpoint.stateSnapshot;
  const lines = [
    `- Latest checkpoint (step ${String(checkpoint.stepIndex)}): ${truncateText(summary, T3_HANDBACK_TEXT_MAX)}`,
  ];
  if (modifiedArtifacts.length > 0) {
    lines.push(`  - Modified: ${truncateText(modifiedArtifacts.join(", "), T3_HANDBACK_TEXT_MAX)}`);
  }
  if (decisionsMade.length > 0) {
    lines.push(`  - Decisions: ${truncateText(decisionsMade.join("; "), T3_HANDBACK_TEXT_MAX)}`);
  }
  return lines;
}

/** The child task's completion context: status, git state, out-of-bounds warning, checklist, latest checkpoint, and final agent comment. */
export function buildT3SubagentContext(
  input: T3SubagentHandbackInput,
  extraLines: readonly string[] = [],
): string {
  const { child } = input;
  const lines: string[] = [
    `- Task: #${input.childLabel} "${child.title}"`,
    `- Status: ${child.status}`,
    ...extraLines,
    ...formatChildGitHandbackLines(input.gitMetadata),
    ...formatOutOfBoundsLines(input),
    ...formatChecklistLines(child.checklist ?? []),
    ...formatCheckpointLines(input.checkpoint),
  ];

  const sections = [lines.join("\n")];
  if (input.finalComment) {
    const who = input.finalComment.author ?? input.finalComment.authorType;
    sections.push(`Final comment from ${who}:\n\n${truncateText(input.finalComment.body, T3_HANDBACK_TEXT_MAX)}`);
  }
  return sections.join("\n\n");
}

export interface T3SubagentEndedInput extends T3SubagentHandbackInput {
  /** The child session's end state: it failed, was stopped, or paused for human input before the task was done. */
  readonly state: "failed" | "stopped" | "needs_human";
  readonly stopReason?: string | undefined;
}

export function describeEndedChild(input: T3SubagentEndedInput): string {
  if (input.state === "needs_human") {
    const what = input.child.needsHuman ?? input.stopReason;
    const reason = what ? ` Needs human: ${truncateText(what, T3_STOP_REASON_MAX)}` : "";
    return `Child task #${input.childLabel} is waiting on a person (needs_human) before the task was done.${reason}`;
  }
  const reason = input.stopReason ? ` Reason: ${truncateText(input.stopReason, T3_STOP_REASON_MAX)}` : "";
  return `The T3 session of child task #${input.childLabel} ${input.state} before the task was done.${reason}`;
}
