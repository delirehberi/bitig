import type { AgentRun } from "@bitig/core";
import type { T3McpClient } from "../client/client";
import type { LaunchedT3Thread, LaunchT3ThreadInput } from "../client/launch";
import { recordLaunchProviderLimitIfNeeded } from "../provider-availability";
import { omitFalsy } from "../records";
import { connectT3Host } from "./connection";
import { publishRun, sameHostId, type T3ServiceDeps } from "./deps";
import { persistLiveGitMetadata } from "./git-metadata";
import { preserveRecordedGit, recordedGitMetadata } from "./launch-checkout";
import { type LaunchPlan, launchRunColumns, moveTaskToInProgress } from "./launch-plan";
import type { LaunchTarget, LaunchTaskInT3Result } from "./launch-target";
import { isQueuedThreadId } from "./queue-payloads";

/** Settles the thread a relaunch replaces. A thread on another host is settled only when that host answers. */
async function settleReplacedThread(
  deps: T3ServiceDeps,
  mcpClient: T3McpClient,
  existingRun: AgentRun,
  { hostId, now }: LaunchTarget,
): Promise<void> {
  if (isQueuedThreadId(existingRun.threadId)) return;
  if (sameHostId(existingRun.hostId, hostId)) {
    await mcpClient.settleThread(existingRun.threadId);
    return;
  }
  if (!existingRun.hostId) return;
  const priorHostClient = await connectT3Host(deps, existingRun.hostId, now).catch(() => undefined);
  await priorHostClient?.settleThread(existingRun.threadId).catch(() => undefined);
}

/** Launches a thread, recording a provider limit when T3 refuses the launch because of one. */
export async function launchThreadOrRecordLimit(
  deps: T3ServiceDeps,
  mcpClient: T3McpClient,
  input: LaunchT3ThreadInput,
  host: { readonly hostId: string | undefined; readonly now: number },
): Promise<LaunchedT3Thread> {
  try {
    return await mcpClient.launchThread(input);
  } catch (error) {
    const { providerInstanceId, model } = input;
    await recordLaunchProviderLimitIfNeeded(deps.store, { ...host, providerInstanceId, model, error });
    throw error;
  }
}

/** Starts the thread right away; a host that cannot take it fails the launch instead of queueing it. */
export async function launchNow(
  deps: T3ServiceDeps,
  mcpClient: T3McpClient,
  plan: LaunchPlan,
): Promise<LaunchTaskInT3Result> {
  const { target, selection } = plan;
  const { task, hostId, t3ProjectId, code, now } = target;
  const existingRun = await deps.store.getAgentRunByTaskId(task.id);
  const priorGit = recordedGitMetadata(existingRun);
  if (existingRun) await settleReplacedThread(deps, mcpClient, existingRun, target);

  const launched = await launchThreadOrRecordLimit(
    deps,
    mcpClient,
    {
      ...plan.thread,
      projectId: t3ProjectId,
      clientRequestId: plan.clientRequestId(existingRun),
      providerInstanceId: selection.providerInstanceId,
      model: selection.model,
      options: selection.options,
      runtimeMode: plan.options.runtimeMode,
    },
    { hostId, now },
  );

  const updatedTask = await moveTaskToInProgress(deps, plan);
  const savedRun = await deps.store.saveAgentRun({
    ...launchRunColumns(plan),
    threadId: launched.threadId,
    link: launched.link,
    state: "working",
  });
  await preserveRecordedGit(deps, savedRun, priorGit, now);
  const withPrior = (await deps.store.getAgentRunByTaskId(task.id)) ?? savedRun;
  const run = await persistLiveGitMetadata(deps, withPrior, launched.gitMetadata, now);
  await publishRun(deps, run);
  return { run, task: updatedTask, ...omitFalsy({ code }) };
}
