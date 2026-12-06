import type {
  T3GitMetadata,
  T3InteractionMode,
  T3ModelSelectionOption,
  T3RuntimeMode,
  T3WorkspaceStrategy,
} from "@bitig/core";
import { firstTextField, isRecord, omitUndefined } from "../records";
import { T3McpError } from "./errors";
import { parseThreadGitMetadata, readWorktreeBranch } from "./git-metadata";
import { toT3ModelSelectionArgs } from "./models";
import type { T3CallTool } from "./session";

export interface LaunchT3ThreadInput {
  projectId: string;
  title: string;
  prompt: string;
  clientRequestId: string;
  workspaceStrategy: T3WorkspaceStrategy;
  /** Base ref for worktree creation (defaults to `HEAD`; set to the umbrella's branch or headSha for child launches, #BIT-190). */
  baseRef?: string | undefined;
  /** Branch name for worktree creation (e.g. `bitig/<child-code>` for child launches, #BIT-190). */
  branch?: string | undefined;
  worktreePath?: string | undefined;
  /** Whether to create the worktree branch from `origin/<baseRef>` (set `false` for local umbrella refs, #BIT-190). */
  startFromOrigin?: boolean | undefined;
  providerInstanceId?: string | undefined;
  model?: string | undefined;
  /** Model options (e.g. effort) sent with the model, in the `t3_thread_configure` shape. */
  options?: readonly T3ModelSelectionOption[] | undefined;
  /** Permission/approval scope for the T3 thread (#BIT-166). */
  runtimeMode?: T3RuntimeMode | undefined;
  /** Interaction mode for the T3 thread, e.g. `plan` for planning conversations (#BIT-270). */
  interactionMode?: T3InteractionMode | undefined;
}

export interface LaunchedT3Thread {
  threadId: string;
  link?: string | undefined;
  gitMetadata?: T3GitMetadata | undefined;
}

/** The `workspaceStrategy` argument; absent for the project's root checkout. */
function workspaceArgs(input: LaunchT3ThreadInput): Record<string, unknown> | undefined {
  if (input.worktreePath) return { type: "existing_worktree", worktreePath: input.worktreePath };
  if (input.workspaceStrategy !== "worktree") return undefined;
  return {
    type: "worktree",
    baseRef: input.baseRef ?? "HEAD",
    ...(input.branch ? { branch: input.branch } : {}),
    ...(input.startFromOrigin !== undefined ? { startFromOrigin: input.startFromOrigin } : {}),
  };
}

function launchArgs(input: LaunchT3ThreadInput): Record<string, unknown> {
  const { model, providerInstanceId, options } = input;
  return omitUndefined({
    projectId: input.projectId,
    title: input.title,
    message: input.prompt,
    clientRequestId: input.clientRequestId,
    workspaceStrategy: workspaceArgs(input),
    modelSelection: model ? toT3ModelSelectionArgs({ model, providerInstanceId, options }) : undefined,
    runtimeMode: input.runtimeMode,
    interactionMode: input.interactionMode,
  });
}

/** T3 puts the thread's fields on the result itself or under `thread`. */
function parseLaunchedThread(payload: Record<string, unknown>) {
  const thread = isRecord(payload.thread) ? payload.thread : {};
  const threadId = firstTextField(payload, "threadId") ?? firstTextField(thread, "threadId", "id");
  if (!threadId) {
    throw new T3McpError("invalid_response", "t3_thread_launch did not return a threadId");
  }
  return {
    threadId,
    link: firstTextField(payload, "link") ?? firstTextField(thread, "link"),
    gitMetadata: parseThreadGitMetadata(isRecord(payload.thread) ? thread : payload),
  };
}

export async function launchThread(callTool: T3CallTool, input: LaunchT3ThreadInput): Promise<LaunchedT3Thread> {
  const payload = await callTool("t3_thread_launch", launchArgs(input));
  const { threadId, link, gitMetadata } = parseLaunchedThread(payload);
  if (typeof gitMetadata.branch !== "string") {
    const branch = (await readWorktreeBranch(callTool, threadId)) ?? input.branch;
    if (branch) gitMetadata.branch = branch;
  }
  return {
    threadId,
    ...(link ? { link } : {}),
    ...(Object.keys(gitMetadata).length > 0 ? { gitMetadata } : {}),
  };
}
