import { COMMENT_BODY_MAX, NEEDS_HUMAN_MAX } from "../constants";
import {
  buildT3SubagentContext,
  describeEndedChild,
  type T3SubagentEndedInput,
  type T3SubagentHandbackInput,
} from "./handback-context";
import { T3_STOP_REASON_MAX, type T3PendingQuestion } from "./live";
import { truncateText } from "./text";

/**
 * Formats pending interactive T3 questions into the text stored on `task.needsHuman` (#BIT-255),
 * returning `undefined` when there are no questions.
 */
export function formatT3PendingQuestionsNeedsHuman(
  questions: readonly T3PendingQuestion[],
): string | undefined {
  const lines: string[] = [];
  for (const item of questions) {
    const question = item.question.trim();
    if (!question) continue;
    const header = item.header?.trim();
    lines.push(header ? `${header}: ${question}` : question);
  }
  if (lines.length === 0) return undefined;
  return truncateText(lines.join("\n"), NEEDS_HUMAN_MAX);
}

/** The comment Bitig records on an umbrella task when its session starts a child session (#BIT-141). */
export function buildT3SubagentStartedComment(input: {
  readonly childLabel: string;
  readonly childTitle: string;
  readonly link?: string | undefined;
}): string {
  const thread = input.link ? ` ([T3 thread](${input.link}))` : "";
  return (
    `Started child task #${input.childLabel} "${input.childTitle}" in a separate T3 session${thread}. ` +
    "This session waits until that task is done, then Bitig resumes it with the child's completion context."
  );
}

/** The comment recorded on the umbrella task when a child task is completed (#BIT-141). */
export function buildT3SubagentCompletedComment(input: T3SubagentHandbackInput): string {
  return truncateText(
    `Child task #${input.childLabel} is ${input.child.status}. Resuming this session.\n\n${buildT3SubagentContext(input)}`,
    COMMENT_BODY_MAX,
  );
}

/** The prompt sent to the umbrella task's T3 thread when a child task is completed (#BIT-141, #BIT-190). */
export function buildT3SubagentCompletedPrompt(input: T3SubagentHandbackInput): string {
  return truncateText(
    [
      `Child task ${input.childLabel} that you started from ${input.parentLabel} is ${input.child.status}.`,
      "",
      buildT3SubagentContext(input),
      "",
      `Continue ${input.parentLabel}: call \`get_task({ id: "${input.parentLabel}" })\` and \`resume_from_checkpoint({ taskId: "${input.parentLabel}" })\`, merge ${input.childLabel}'s branch into ${input.parentLabel}'s integration branch (merging with care if ${input.childLabel} left its declared paths, resolving conflicts, running \`make check\`, calling \`report_child_merge({ parentTaskId: "${input.parentLabel}", childTaskId: "${input.childLabel}", mergedSha: "<sha>" })\`, and removing ${input.childLabel}'s worktree and branch; or setting \`needsHuman\` on ${input.parentLabel} if a conflict cannot be resolved safely or \`make check\` fails), then move on to the next related task or finish the umbrella task.`,
    ].join("\n"),
    COMMENT_BODY_MAX,
  );
}

/** The comment recorded on the umbrella task when a child session fails, stops, or sets needsHuman (#BIT-141, #BIT-189). */
export function buildT3SubagentEndedComment(input: T3SubagentEndedInput): string {
  const extra =
    input.state === "needs_human" && input.child.needsHuman
      ? [`- Needs human: ${truncateText(input.child.needsHuman, T3_STOP_REASON_MAX)}`]
      : [];
  return truncateText(
    `${describeEndedChild(input)} This session no longer waits for it.\n\n${buildT3SubagentContext(input, extra)}`,
    COMMENT_BODY_MAX,
  );
}

/** The prompt sent to the umbrella task's T3 thread when a child session fails, stops, or sets needsHuman (#BIT-141, #BIT-189). */
export function buildT3SubagentEndedPrompt(input: T3SubagentEndedInput): string {
  const extra =
    input.state === "needs_human" && input.child.needsHuman
      ? [`- Needs human: ${truncateText(input.child.needsHuman, T3_STOP_REASON_MAX)}`]
      : [];
  return truncateText(
    [
      `${describeEndedChild(input)} You started it from ${input.parentLabel}.`,
      "",
      buildT3SubagentContext(input, extra),
      "",
      `Decide how ${input.parentLabel} continues: restart the child with \`start_t3_thread({ taskId: "${input.childLabel}", parentTaskId: "${input.parentLabel}" })\`, move on to another related task, or ask a person through a comment and \`needsHuman\` on ${input.parentLabel}.`,
    ].join("\n"),
    COMMENT_BODY_MAX,
  );
}
