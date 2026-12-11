import { reserveWorkQueueLaunch } from "../../work-queue/dispatcher";
import { loadHandoffContext } from "../handoff-context";
import type { T3McpClient } from "../client/client";
import { omitFalsy } from "../records";
import { connectT3Host, ifT3Reachable } from "./connection";
import type { T3ServiceDeps } from "./deps";
import { assertPriorThreadIdle, resolveExistingWorktree } from "./launch-checkout";
import { launchNow } from "./launch-now";
import { loadLaunchPromptContext, planLaunch, resolveLaunchSelection } from "./launch-plan";
import { queueLaunch } from "./launch-queued";
import {
  type LaunchTarget,
  type LaunchTaskInT3Options,
  type LaunchTaskInT3Result,
  resolveLaunchTarget,
} from "./launch-target";
import { assertRootWorkspaceFree, assertRootWorkspaceFreeOffline } from "./root-workspace";
import { loadRoleProjectBrief, requireTaskRunRole } from "./run-role";

/**
 * Connects to the host, or resolves `undefined` when it is offline and the launch may be queued.
 * A root-workspace launch is refused while another session is active in that checkout.
 */
async function openLaunchClient(
  deps: T3ServiceDeps,
  target: LaunchTarget,
  requireActiveConnection: boolean,
): Promise<T3McpClient | undefined> {
  const { hostId, t3ProjectId, parent, task, now } = target;
  const workspace = { hostId, t3ProjectId, ignoredTaskIds: [parent?.task.id, task.id] };
  const connect = async () => {
    const mcpClient = await connectT3Host(deps, hostId, now);
    if (target.workspaceStrategy === "root") await assertRootWorkspaceFree(deps, mcpClient, workspace, now);
    return mcpClient;
  };
  if (requireActiveConnection) return connect();

  const connected = await ifT3Reachable(connect);
  if (!connected && target.workspaceStrategy === "root") {
    await assertRootWorkspaceFreeOffline(deps, workspace);
  }
  return connected?.value;
}

/**
 * Starts a T3 thread for a Bitig task after verifying:
 * 1. The task exists and is not waiting for human approval (`pendingApproval`).
 * 2. All tasks in `dependsOn` are finished (`done` or `archived`).
 * 3. The task's Bitig project is mapped to an existing T3 project.
 * 4. A T3 OAuth connection is configured for the mapped host. When the host is offline or its token is expired,
 *    the approved launch is durably queued in D1 (`state: "queued"`) and dispatched once on reconnect (#BIT-161).
 *
 * With `parentTaskRef` (#BIT-141, #BIT-189, #BIT-190), the task starts as a child session of an umbrella task: a
 * dependency on that umbrella task does not block it, the child worktree branches from the umbrella's reported
 * branch/head (`bitig/<child-code>`), the child run is recorded in `agent_run_children`, and the umbrella task's
 * run moves to `waiting_subagent` until all running children of the batch have ended.
 */
export async function launchTaskInT3(
  deps: T3ServiceDeps,
  options: LaunchTaskInT3Options,
): Promise<LaunchTaskInT3Result> {
  const { requireActiveConnection = false } = options;
  const target = await resolveLaunchTarget(deps, options);
  const { task, code } = target;
  const mcpClient = await openLaunchClient(deps, target, requireActiveConnection);
  const handoffPacket = await loadHandoffContext(deps, task);
  const promptContext = await loadLaunchPromptContext(deps, target);
  const role = await requireTaskRunRole(deps, task, target.now);
  const selection = await resolveLaunchSelection(deps, target, options, { mcpClient, role });

  const reservation = await reserveWorkQueueLaunch(deps, task.id);
  if (reservation?.existing) {
    return { run: reservation.existing, task, ...omitFalsy({ code }) };
  }

  const existingRun = await deps.store.getAgentRunByTaskId(task.id);
  if (mcpClient) await assertPriorThreadIdle(mcpClient, existingRun);
  const existingWorktree = await resolveExistingWorktree(mcpClient, existingRun);
  const projectBrief = await loadRoleProjectBrief(deps, role, task.projectId);
  const resolved = { promptContext, selection, role, projectBrief, handoffPacket, reservation, existingWorktree };
  const plan = planLaunch(target, options, resolved);
  return requireActiveConnection && mcpClient ? launchNow(deps, mcpClient, plan) : queueLaunch(deps, mcpClient, plan);
}
