import { sanitizePlanningContextText } from "./planning-text";
import { PROJECT_T3_CONTEXT_CLOSE_TAG, PROJECT_T3_CONTEXT_OPEN_TAG } from "./project-context";
import { DEFAULT_PROJECT_T3_THREAD_MODE, type ProjectT3ThreadMode } from "./project-thread";

/** A label for the project in prompts, e.g. `"Bitig" (BIT)`. */
export function formatProjectT3Label(project: { readonly name: string; readonly key?: string | undefined }): string {
  return project.key ? `"${project.name}" (${project.key})` : `"${project.name}"`;
}

const PROJECT_PLANNING_INSTRUCTIONS =
  "Answer as a planning partner: read the code and docs freely, never edit files or run destructive commands, " +
  "and use Bitig MCP to read tasks (`list_tasks`, `get_task`, `list_comments`) and to draft tasks with `add_task` " +
  "(drafted tasks stay pending approval — do not start, complete, or delete tasks).";

/** Tells a planning agent which conversation its drafts belong to (#BIT-275). */
function planningConversationLine(conversationId: string): string {
  return `This Bitig conversation id is ${conversationId}. Pass it as \`sourceThreadId\` every time you call \`add_task\`, so the drafts appear in this conversation for review.`;
}

/**
 * The first prompt of a project-level thread (#BIT-127, #BIT-270, #BIT-271). Work threads warn the
 * agent not to touch Bitig tasks unless asked; planning threads instruct the agent to act as a
 * read-only planning partner and optionally prepend a `<bitig-project-context>` block.
 */
export function buildProjectT3LaunchPrompt(input: {
  readonly project: { readonly name: string; readonly key?: string | undefined };
  readonly prompt: string;
  readonly mode?: ProjectT3ThreadMode | undefined;
  readonly context?: string | undefined;
  /** Bitig conversation record id, given to planning agents (#BIT-275). */
  readonly conversationId?: string | undefined;
}): string {
  const mode = input.mode ?? DEFAULT_PROJECT_T3_THREAD_MODE;
  if (mode === "planning") {
    const trimmedContext = input.context?.trim();
    const sanitizedContext = trimmedContext ? sanitizePlanningContextText(trimmedContext) : "";
    return [
      `Planning conversation for Bitig project ${formatProjectT3Label(input.project)}.`,
      PROJECT_PLANNING_INSTRUCTIONS,
      ...(input.conversationId ? [planningConversationLine(input.conversationId)] : []),
      ...(sanitizedContext
        ? ["", PROJECT_T3_CONTEXT_OPEN_TAG, sanitizedContext, PROJECT_T3_CONTEXT_CLOSE_TAG]
        : []),
      "",
      input.prompt.trim(),
    ].join("\n");
  }
  return [
    `Project-level message from Bitig project ${formatProjectT3Label(input.project)}.`,
    "There is no Bitig task for this thread: do not create, update, or complete Bitig tasks unless asked to.",
    "",
    input.prompt.trim(),
  ].join("\n");
}

const IDEA_PLANNING_HEADER_LINE = "Planning conversation without a Bitig project.";
const IDEA_PLANNING_INSTRUCTIONS =
  "Answer as a planning partner for a new idea: ask questions, compare options and shape the scope. Never edit files " +
  "or run destructive commands. There is no Bitig project yet, so do not create, update, or complete Bitig tasks " +
  "until the person has created a project from this conversation.";

/** The first prompt of a conversation without a project (#BIT-277). */
export function buildIdeaT3LaunchPrompt(input: { readonly prompt: string; readonly conversationId: string }): string {
  return [
    IDEA_PLANNING_HEADER_LINE,
    IDEA_PLANNING_INSTRUCTIONS,
    `This Bitig conversation id is ${input.conversationId}. Once a project exists, pass it as \`sourceThreadId\` every time you call \`add_task\`.`,
    "",
    input.prompt.trim(),
  ].join("\n");
}

const IDEA_LAUNCH_PROMPT_HEADER_PATTERN =
  /^Planning conversation without a Bitig project\.\n[^\n]+\nThis Bitig conversation id is [^\n]+\n\n/;

/** The line put before a follow-up after a project thread switches models. */
export function buildProjectT3ModelSwitchNotice(to: string): string {
  return `The thread switched to ${to}. Continue from the conversation so far.`;
}

const PROJECT_LAUNCH_PROMPT_HEADER_PATTERN =
  /^Project-level message from Bitig project [^\n]+\nThere is no Bitig task for this thread: do not create, update, or complete Bitig tasks unless asked to\.\n\n/;

const PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN =
  /^Planning conversation for Bitig project [^\n]+\nAnswer as a planning partner: read the code and docs freely, never edit files or run destructive commands, and use Bitig MCP to read tasks \(`list_tasks`, `get_task`, `list_comments`\) and to draft tasks with `add_task` \(drafted tasks stay pending approval — do not start, complete, or delete tasks\)\.\n(?:This Bitig conversation id is [^\n]+\n)?\n/;

const PROJECT_PLANNING_CONTEXT_BLOCK_PATTERN =
  /^<bitig-project-context>\n([\s\S]*?)\n<\/bitig-project-context>\n\n/;

const PROJECT_MODEL_SWITCH_NOTICE_PATTERN =
  /^The thread switched to [^\n]+\. Continue from the conversation so far\.\n\n/;

/**
 * Extracts the injected `<bitig-project-context>` Markdown block from a planning thread's initial
 * user message (#BIT-271), or `undefined` when the message has no injected planning context.
 */
export function extractProjectT3PlanningContext(text: string): string | undefined {
  if (!PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN.test(text)) {
    return undefined;
  }
  const afterHeader = text.replace(PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN, "");
  const match = PROJECT_PLANNING_CONTEXT_BLOCK_PATTERN.exec(afterHeader);
  const extracted = match?.[1]?.trim();
  return extracted && extracted.length > 0 ? extracted : undefined;
}

/**
 * Strips the synthetic Bitig launch header, injected planning context block, or model-switch notice
 * from a person's project-level prompt so the conversation view shows only what the person wrote
 * (#BIT-131, #BIT-270, #BIT-271).
 */
export function stripProjectT3PromptHeader(text: string): string {
  if (PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN.test(text)) {
    return text
      .replace(PROJECT_PLANNING_LAUNCH_PROMPT_HEADER_PATTERN, "")
      .replace(PROJECT_PLANNING_CONTEXT_BLOCK_PATTERN, "")
      .replace(PROJECT_MODEL_SWITCH_NOTICE_PATTERN, "");
  }
  return text
    .replace(IDEA_LAUNCH_PROMPT_HEADER_PATTERN, "")
    .replace(PROJECT_LAUNCH_PROMPT_HEADER_PATTERN, "")
    .replace(PROJECT_MODEL_SWITCH_NOTICE_PATTERN, "");
}
