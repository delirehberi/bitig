import { COMMENT_BODY_MAX } from "../constants";
import {
  buildT3SubagentCompletedComment,
  buildT3SubagentCompletedPrompt,
  buildT3SubagentEndedComment,
  buildT3SubagentEndedPrompt,
} from "./handback";
import { buildT3SubagentContext, type T3SubagentHandbackInput } from "./handback-context";
import { T3_STOP_REASON_MAX } from "./live";
import { truncateText } from "./text";

export interface T3SubagentBatchHandbackChildItem extends Omit<T3SubagentHandbackInput, "parentLabel"> {
  readonly state: "done" | "failed" | "stopped" | "needs_human";
  readonly stopReason?: string | undefined;
}

export interface T3SubagentBatchHandbackInput {
  readonly parentLabel: string;
  readonly children: readonly T3SubagentBatchHandbackChildItem[];
}

function buildBatchChildSection(
  parentLabel: string,
  item: T3SubagentBatchHandbackChildItem,
): string {
  const extra: string[] = [`- Result: ${item.state}`];
  if (item.state === "needs_human" && item.child.needsHuman) {
    extra.push(`- Needs human: ${truncateText(item.child.needsHuman, T3_STOP_REASON_MAX)}`);
  } else if ((item.state === "failed" || item.state === "stopped") && item.stopReason) {
    extra.push(`- Stop reason: ${truncateText(item.stopReason, T3_STOP_REASON_MAX)}`);
  }
  const context = buildT3SubagentContext({ ...item, parentLabel }, extra);
  return [`### #${item.childLabel}: ${item.child.title} (${item.state})`, "", context].join("\n");
}

/**
 * Builds the comment recorded on the umbrella task when all running child tasks in a batch have
 * ended (#BIT-189). For a single-child batch, delegates to the single-child builders so existing
 * single-child wording is unchanged.
 */
export function buildT3SubagentBatchHandbackComment(input: T3SubagentBatchHandbackInput): string {
  if (input.children.length === 1) {
    const only = input.children[0];
    if (only) {
      if (only.state === "done") {
        return buildT3SubagentCompletedComment({ ...only, parentLabel: input.parentLabel });
      }
      return buildT3SubagentEndedComment({
        ...only,
        parentLabel: input.parentLabel,
        state: only.state,
        stopReason: only.stopReason,
      });
    }
  }
  const summaryParts = input.children.map((c) => `#${c.childLabel} (${c.state})`);
  const header = `Child batch (${String(input.children.length)} tasks: ${summaryParts.join(", ")}) has ended. Resuming this session.`;
  const sections = input.children.map((c) => buildBatchChildSection(input.parentLabel, c));
  return truncateText([header, "", ...sections].join("\n\n"), COMMENT_BODY_MAX);
}

/**
 * Builds the resume prompt sent to the umbrella task's T3 thread when all running child tasks in
 * a batch have ended (#BIT-189, #BIT-190). For a single-child batch, delegates to the single-child builders
 * so existing single-child wording is unchanged.
 */
export function buildT3SubagentBatchHandbackPrompt(input: T3SubagentBatchHandbackInput): string {
  if (input.children.length === 1) {
    const only = input.children[0];
    if (only) {
      if (only.state === "done") {
        return buildT3SubagentCompletedPrompt({ ...only, parentLabel: input.parentLabel });
      }
      return buildT3SubagentEndedPrompt({
        ...only,
        parentLabel: input.parentLabel,
        state: only.state,
        stopReason: only.stopReason,
      });
    }
  }
  const summaryParts = input.children.map((c) => `${c.childLabel} (${c.state})`);
  const header = `All ${String(input.children.length)} child tasks in the batch you started from ${input.parentLabel} have ended: ${summaryParts.join(", ")}.`;
  const sections = input.children.map((c) => buildBatchChildSection(input.parentLabel, c));
  const footer = `Continue ${input.parentLabel}: call \`get_task({ id: "${input.parentLabel}" })\` and \`resume_from_checkpoint({ taskId: "${input.parentLabel}" })\`, review each child's result, branch, head commit, and diff stat above, merge each finished child branch into ${input.parentLabel}'s integration branch in task \`order\` (merging with care any child flagged for leaving its declared paths, resolving conflicts, running \`make check\`, calling \`report_child_merge({ parentTaskId: "${input.parentLabel}", childTaskId: "<child-code>", mergedSha: "<sha>" })\`, and removing that child's worktree and branch; or setting \`needsHuman\` on ${input.parentLabel} if a conflict cannot be resolved safely or \`make check\` fails), report updated git metadata on ${input.parentLabel}, then start the next batch with \`start_ready_children({ parentTaskId: "${input.parentLabel}" })\`, retry or escalate any failed/stopped/needs_human child, or open one pull request from ${input.parentLabel}'s integration branch and finish ${input.parentLabel}.`;
  return truncateText([header, "", ...sections, "", footer].join("\n\n"), COMMENT_BODY_MAX);
}
