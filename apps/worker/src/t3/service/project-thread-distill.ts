import {
  defaultIdGenerator,
  NotFoundError,
  PROJECT_T3_MESSAGES_PAGE_LIMIT,
  type ProjectT3Thread,
  type T3ThreadMessage,
  toTimestamp,
} from "@bitig/core";
import type { T3McpClient } from "../client";
import { buildDistillFollowUp, type DistillResult, extractDistillResult } from "../distill";
import { resolveTaskProposal } from "../task-proposal";
import { currentTime, type T3ServiceDeps } from "./deps";
import { sendProjectT3Message } from "./project-thread-message";
import { requireProject } from "./project-thread-scope";
import { updateProjectT3Thread } from "./project-thread-update";

export interface DistillProjectT3ThreadOptions {
  hostId?: string | undefined;
  /** Archive the conversation once its distillation reply arrives (#BIT-276). */
  archive?: boolean | undefined;
}

/**
 * Sends the fixed Distill follow-up to a project thread (#BIT-276). The reply is captured later by
 * `captureDistillResult` when messages are read, so a Distill-and-archive waits for that reply.
 * A thread that already awaits a distillation is returned unchanged.
 */
export async function distillProjectT3Thread(
  deps: T3ServiceDeps,
  projectId: string,
  threadId: string,
  options: DistillProjectT3ThreadOptions = {},
): Promise<ProjectT3Thread> {
  await requireProject(deps.storage, projectId);
  const existing = await deps.store.getProjectThread(projectId, threadId, options.hostId);
  if (!existing) {
    throw new NotFoundError("t3_thread", threadId);
  }
  if (existing.distillRequestedAt !== undefined) {
    return existing;
  }

  const [runLevels, tasks] = await Promise.all([deps.store.listRunLevels(), deps.storage.getTasks({ projectId })]);
  const draftedTitles = tasks.filter((task) => task.sourceThreadId === existing.id).map((task) => task.title);
  const now = currentTime(deps);
  const requestedAt = toTimestamp(new Date(now));
  const armed = { hostId: existing.hostId, distillRequestedAt: now, distillArchiveRequested: options.archive === true };
  await deps.store.updateProjectThread(projectId, existing.threadId, armed);
  try {
    return await sendProjectT3Message(deps, projectId, threadId, {
      body: buildDistillFollowUp({ requestedAt, runLevels, draftedTitles }),
      hostId: options.hostId,
    });
  } catch (err) {
    await deps.store.updateProjectThread(projectId, existing.threadId, {
      hostId: existing.hostId,
      distillRequestedAt: null,
      distillArchiveRequested: false,
    });
    throw err;
  }
}

const ENDED_STATES: ReadonlySet<ProjectT3Thread["state"]> = new Set(["finished", "failed", "stopped"]);
/** T3's limit per message; a plan of many tasks is longer than the messages shown in Bitig. */
const REPLY_MAX_CHARS = 50_000;
const REPLY_MAX_PAGES = 10;
const UNUSABLE_REPLY = "The agent's turn ended without a distillation Bitig can read. Press Distill to try again.";

/**
 * Reads the thread again once the turn has ended. A page read while the agent was still writing can
 * hold a partial reply, and later pages start after it. Resolves to `null` when the request was
 * delivered but has no usable answer.
 */
async function readEndedReply(
  client: T3McpClient,
  thread: ProjectT3Thread,
  requestedAt: string,
): Promise<DistillResult | null | undefined> {
  let afterPosition: number | undefined;
  let isDelivered = false;
  for (let page = 0; page < REPLY_MAX_PAGES; page++) {
    const readout = await client.readThreadMessages(thread.threadId, {
      afterPosition,
      limit: PROJECT_T3_MESSAGES_PAGE_LIMIT,
      maxCharsPerItem: REPLY_MAX_CHARS,
    });
    const result = extractDistillResult(readout.messages, requestedAt);
    if (result) return result;
    isDelivered ||= readout.messages.some((message) => message.text.includes(requestedAt));
    if (!readout.hasMore || readout.nextPosition === null) break;
    afterPosition = readout.nextPosition;
  }
  return isDelivered ? null : undefined;
}

async function saveDistillResult(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  result: DistillResult,
  { projectId, hostId, requestedAt }: { projectId: string; hostId: string; requestedAt: string },
): Promise<ProjectT3Thread> {
  const now = currentTime(deps);
  const [project, tasks, runLevels] = await Promise.all([
    requireProject(deps.storage, projectId),
    deps.storage.getTasks({ projectId }),
    deps.store.listRunLevels(),
  ]);
  const taskProposal = resolveTaskProposal(result.tasks, { project, tasks, runLevels, conversationId: thread.id });
  // Archiving waits until a person has dealt with the proposed tasks.
  const canArchive = taskProposal.tasks.length === 0 && taskProposal.error === undefined;
  const captured = await deps.store.updateProjectThread(projectId, thread.threadId, {
    hostId,
    ifDistillRequestedAt: Date.parse(requestedAt),
    distillSummary: result.summary,
    taskProposal,
    distilledAt: now,
    distillRequestedAt: null,
    ...(canArchive ? { distillArchiveRequested: false } : {}),
    updatedAt: now,
  });
  // Another read captured this reply first.
  if (!captured) return (await deps.store.getProjectThread(projectId, thread.threadId, hostId)) ?? thread;
  if (result.decisions.length > 0) {
    await deps.store.saveDecisionNote({
      id: defaultIdGenerator(),
      projectId,
      sourceThreadId: thread.id,
      body: result.decisions.map((decision) => `- ${decision}`).join("\n"),
      createdAt: now,
    });
  }
  if (!canArchive || thread.distillArchiveRequested !== true) return captured;
  return updateProjectT3Thread(deps, { projectId, threadId: thread.threadId, hostId }, { archived: true });
}

/**
 * Saves the distillation once the agent's reply for the pending request arrived: the summary and
 * proposed tasks on the thread, the decisions as a project note for new planning conversations, and
 * the archive if one was requested and no proposed task waits for review (#BIT-276, #BIT-395).
 */
export async function captureDistillResult(
  deps: T3ServiceDeps,
  thread: ProjectT3Thread,
  messages: readonly T3ThreadMessage[],
  { projectId, hostId, client }: { projectId: string; hostId: string; client: T3McpClient },
): Promise<ProjectT3Thread> {
  const requestedAt = thread.distillRequestedAt;
  if (requestedAt === undefined) {
    return thread;
  }
  let result: DistillResult | null | undefined = extractDistillResult(messages, requestedAt);
  if (!result && ENDED_STATES.has(thread.state)) {
    result = await readEndedReply(client, thread, requestedAt);
  }
  if (result === undefined) {
    return thread;
  }
  if (result) {
    return saveDistillResult(deps, thread, result, { projectId, hostId, requestedAt });
  }
  const failed = await deps.store.updateProjectThread(projectId, thread.threadId, {
    hostId,
    ifDistillRequestedAt: Date.parse(requestedAt),
    taskProposal: { tasks: [], error: UNUSABLE_REPLY },
    distillRequestedAt: null,
    distillArchiveRequested: false,
  });
  return failed ?? thread;
}
