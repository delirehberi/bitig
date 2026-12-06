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
  ];

  if (input.outOfBoundsPaths && input.outOfBoundsPaths.length > 0) {
    const declaredInfo =
      input.declaredTouches && input.declaredTouches.length > 0
        ? ` (declared touches: ${input.declaredTouches.map((p) => `\`${p}\``).join(", ")})`
        : "";
    lines.push(
      `- Warning — left declared paths${declaredInfo}: ${input.outOfBoundsPaths.map((p) => `\`${p}\``).join(", ")} — merge with care`,
    );
  }

  const checklist = child.checklist ?? [];
  if (checklist.length > 0) {
    const done = checklist.filter((item) => item.done).length;
    lines.push(`- Checklist: ${String(done)}/${String(checklist.length)} done`);
    for (const item of checklist.slice(0, T3_HANDBACK_CHECKLIST_MAX)) {
      lines.push(`  - [${item.done ? "x" : " "}] ${item.text}`);
    }
    const hidden = checklist.length - T3_HANDBACK_CHECKLIST_MAX;
    if (hidden > 0) {
      lines.push(`  - \u2026and ${String(hidden)} more`);
    }
  }

  const snapshot = input.checkpoint?.stateSnapshot;
  if (snapshot) {
    lines.push(`- Latest checkpoint (step ${String(input.checkpoint.stepIndex)}): ${truncateText(snapshot.summary, T3_HANDBACK_TEXT_MAX)}`);
    if (snapshot.modifiedArtifacts.length > 0) {
      lines.push(`  - Modified: ${truncateText(snapshot.modifiedArtifacts.join(", "), T3_HANDBACK_TEXT_MAX)}`);
    }
    if (snapshot.decisionsMade.length > 0) {
      lines.push(`  - Decisions: ${truncateText(snapshot.decisionsMade.join("; "), T3_HANDBACK_TEXT_MAX)}`);
    }
  }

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
