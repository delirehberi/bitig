import {
  buildIdeaT3LaunchPrompt,
  buildProjectT3LaunchPrompt,
  buildProjectT3ThreadTitle,
  DEFAULT_PROJECT_T3_THREAD_MODE,
  DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY,
  defaultIdGenerator,
  type Project,
  type ProjectT3Thread,
  type ProjectT3ThreadMode,
  type T3ModelSelection,
  type T3WorkspaceStrategy,
} from "@bitig/core";
import { decisionNoteKnowledgeProvider, loadProjectPlanningContext } from "../planning-context";
import { currentTime, makeValidationIssue, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { requireProject } from "./project-thread-scope";
import type { T3McpClient } from "../client/client";
import { connectT3Host } from "./connection";

export interface LaunchProjectThreadInT3Options {
  projectId: string;
  prompt: string;
  mode?: ProjectT3ThreadMode | undefined;
  workspaceStrategy?: T3WorkspaceStrategy | undefined;
  modelSelection?: T3ModelSelection | undefined;
  actor?: string | undefined;
}

interface ConversationLaunch {
  readonly id: string;
  readonly projectId: string | null;
  readonly hostId: string;
  readonly t3ProjectId: string;
  readonly options: LaunchIdeaThreadInT3Options;
  /** The person's message with the header for its mode. */
  readonly launchPrompt: string;
  readonly workspaceStrategy: T3WorkspaceStrategy;
  readonly mode: ProjectT3ThreadMode;
  readonly now: number;
}

/** The record ID doubles as T3's idempotency key, so a retried request cannot start a second thread. */
async function launchConversation(
  deps: T3ServiceDeps,
  mcpClient: T3McpClient,
  launch: ConversationLaunch,
): Promise<ProjectT3Thread> {
  const { id, projectId, hostId, t3ProjectId, options, workspaceStrategy, mode, now } = launch;
  const { modelSelection: selection } = options;
  const title = buildProjectT3ThreadTitle(options.prompt);
  const launched = await mcpClient.launchThread({
    ...selection,
    projectId: t3ProjectId,
    title,
    prompt: launch.launchPrompt,
    clientRequestId: id,
    workspaceStrategy,
    interactionMode: mode === "planning" ? "plan" : undefined,
  });
  return deps.store.saveProjectThread({
    id,
    projectId,
    hostId,
    t3ProjectId,
    threadId: launched.threadId,
    title,
    link: launched.link,
    state: "working",
    selection,
    workspaceStrategy,
    mode,
    startedBy: (options.actor?.trim() ?? "") || "t3",
    startedAt: now,
    updatedAt: now,
  });
}

async function buildProjectLaunchPrompt(
  deps: T3ServiceDeps,
  project: Project,
  conversation: { readonly id: string; readonly prompt: string; readonly mode: ProjectT3ThreadMode },
): Promise<string> {
  const { id: conversationId, prompt, mode } = conversation;
  if (mode !== "planning") return buildProjectT3LaunchPrompt({ project, prompt, mode, conversationId });
  const { storage, store, knowledgeProvider = decisionNoteKnowledgeProvider(store) } = deps;
  const context = await loadProjectPlanningContext({ storage, knowledgeProvider }, { project, prompt });
  return buildProjectT3LaunchPrompt({ project, prompt, mode, conversationId, context });
}

/**
 * Starts a T3 thread for a Bitig project without a task (#BIT-127, #BIT-270), either in `work` mode
 * (default) or in `planning` mode. Refused when the project is archived, is not mapped to a T3
 * project, or no valid T3 connection exists. Planning threads always run in `root` (never creating a
 * worktree), pass `interactionMode: "plan"`, and prepend the planning-partner prompt header.
 */
export async function launchProjectThreadInT3(
  deps: T3ServiceDeps,
  options: LaunchProjectThreadInT3Options,
): Promise<ProjectT3Thread> {
  const now = currentTime(deps);
  const project = await requireProject(deps.storage, options.projectId);
  if (project.archived) {
    makeValidationIssue("projectId", `Project "${project.name}" is archived. Restore it before messaging T3.`);
  }

  const mapping = await deps.store.getProjectMapping(project.id);
  if (!mapping) {
    makeValidationIssue(
      "projectId",
      `Project "${project.name}" is not mapped to a T3 project. Map it in Settings first.`,
    );
  }

  const hostId = requireRecordedHostId(mapping.hostId);
  const mcpClient = await connectT3Host(deps, hostId, now);

  const id = defaultIdGenerator();
  const { prompt, mode = DEFAULT_PROJECT_T3_THREAD_MODE } = options;
  return launchConversation(deps, mcpClient, {
    id,
    projectId: project.id,
    hostId,
    t3ProjectId: mapping.t3ProjectId,
    options,
    launchPrompt: await buildProjectLaunchPrompt(deps, project, { id, prompt, mode }),
    workspaceStrategy:
      mode === "planning" ? "root" : (options.workspaceStrategy ?? DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY),
    mode,
    now,
  });
}

export interface LaunchIdeaThreadInT3Options {
  prompt: string;
  modelSelection?: T3ModelSelection | undefined;
  actor?: string | undefined;
}

/**
 * Starts a conversation without a project (#BIT-277): always a planning thread in the root of the
 * organisation's ideas workspace.
 */
export async function launchIdeaThreadInT3(
  deps: T3ServiceDeps,
  options: LaunchIdeaThreadInT3Options,
): Promise<ProjectT3Thread> {
  const now = currentTime(deps);
  const workspace = await deps.store.getIdeasWorkspace();
  if (!workspace) {
    makeValidationIssue("ideasWorkspace", "No ideas workspace is configured. Choose one in Settings first.");
  }
  const hostId = workspace.hostId;
  const mcpClient = await connectT3Host(deps, hostId, now);

  const id = defaultIdGenerator();
  return launchConversation(deps, mcpClient, {
    id,
    projectId: null,
    hostId,
    t3ProjectId: workspace.t3ProjectId,
    options,
    launchPrompt: buildIdeaT3LaunchPrompt({ prompt: options.prompt, conversationId: id }),
    workspaceStrategy: "root",
    mode: "planning",
    now,
  });
}
