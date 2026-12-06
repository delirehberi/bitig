import {
  buildIdeaT3LaunchPrompt,
  buildProjectT3LaunchPrompt,
  buildProjectT3ThreadTitle,
  DEFAULT_PROJECT_T3_THREAD_MODE,
  DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY,
  defaultIdGenerator,
  type ProjectT3Thread,
  type ProjectT3ThreadMode,
  type T3ModelSelection,
  type T3WorkspaceStrategy,
} from "@bitig/core";
import { decisionNoteKnowledgeProvider, loadProjectPlanningContext } from "../planning-context";
import { resolveActiveT3ConnectionAndClient } from "./connection";
import { makeValidationIssue, requireRecordedHostId, type T3ServiceDeps } from "./deps";
import { requireProject } from "./project-thread-scope";

export interface LaunchProjectThreadInT3Options {
  projectId: string;
  prompt: string;
  mode?: ProjectT3ThreadMode | undefined;
  workspaceStrategy?: T3WorkspaceStrategy | undefined;
  modelSelection?: T3ModelSelection | undefined;
  actor?: string | undefined;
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
  const now = deps.now ? deps.now() : Date.now();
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

  const { connection, client: mcpClient } = await resolveActiveT3ConnectionAndClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: requireRecordedHostId(mapping.hostId),
    fetchFn: deps.fetchFn,
    now,
  });

  // The record ID doubles as T3's idempotency key, so a retried request cannot start a second thread.
  const id = defaultIdGenerator();
  const mode: ProjectT3ThreadMode = options.mode ?? DEFAULT_PROJECT_T3_THREAD_MODE;
  const workspaceStrategy: T3WorkspaceStrategy =
    mode === "planning" ? "root" : (options.workspaceStrategy ?? DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY);
  const title = buildProjectT3ThreadTitle(options.prompt);
  const selection = options.modelSelection;
  const planningContext =
    mode === "planning"
      ? await loadProjectPlanningContext(
          {
            storage: deps.storage,
            knowledgeProvider: deps.knowledgeProvider ?? decisionNoteKnowledgeProvider(deps.store),
          },
          { project, prompt: options.prompt },
        )
      : undefined;
  const launched = await mcpClient.launchThread({
    projectId: mapping.t3ProjectId,
    title,
    prompt: buildProjectT3LaunchPrompt({
      project,
      prompt: options.prompt,
      mode,
      conversationId: id,
      ...(planningContext !== undefined ? { context: planningContext } : {}),
    }),
    clientRequestId: id,
    workspaceStrategy,
    providerInstanceId: selection?.providerInstanceId,
    model: selection?.model,
    options: selection?.options,
    ...(mode === "planning" ? { interactionMode: "plan" } : {}),
  });

  const actor = (options.actor?.trim() ?? "") || "t3";
  return deps.store.saveProjectThread({
    id,
    projectId: project.id,
    hostId: mapping.hostId ?? connection.id,
    t3ProjectId: mapping.t3ProjectId,
    threadId: launched.threadId,
    title,
    link: launched.link,
    state: "working",
    selection,
    workspaceStrategy,
    mode,
    startedBy: actor,
    startedAt: now,
    updatedAt: now,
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
  const now = deps.now ? deps.now() : Date.now();
  const workspace = await deps.store.getIdeasWorkspace();
  if (!workspace) {
    makeValidationIssue("ideasWorkspace", "No ideas workspace is configured. Choose one in Settings first.");
  }
  const { client: mcpClient } = await resolveActiveT3ConnectionAndClient({
    store: deps.store,
    encryptionKey: deps.encryptionKey,
    hostId: workspace.hostId,
    fetchFn: deps.fetchFn,
    now,
  });

  const id = defaultIdGenerator();
  const title = buildProjectT3ThreadTitle(options.prompt);
  const selection = options.modelSelection;
  const launched = await mcpClient.launchThread({
    projectId: workspace.t3ProjectId,
    title,
    prompt: buildIdeaT3LaunchPrompt({ prompt: options.prompt, conversationId: id }),
    clientRequestId: id,
    workspaceStrategy: "root",
    providerInstanceId: selection?.providerInstanceId,
    model: selection?.model,
    options: selection?.options,
    interactionMode: "plan",
  });

  const actor = (options.actor?.trim() ?? "") || "t3";
  return deps.store.saveProjectThread({
    id,
    projectId: null,
    hostId: workspace.hostId,
    t3ProjectId: workspace.t3ProjectId,
    threadId: launched.threadId,
    title,
    link: launched.link,
    state: "working",
    selection,
    workspaceStrategy: "root",
    mode: "planning",
    startedBy: actor,
    startedAt: now,
    updatedAt: now,
  });
}
