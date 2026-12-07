import type { Task, UpdateTaskInputSchema } from "@bitig/core";
import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "../../index";
import {
  assertHierarchyMutationAllowed,
  reconcileUmbrellaAfterChildNeedsHumanResolved,
} from "../../t3/service";
import { markTaskFeedbackApproved } from "../feedback";
import { buildServiceDeps } from "../t3";
import {
  handBackFinishedTaskInBackground,
  handBackNeedsHumanTaskInBackground,
  settleArchivedTaskInBackground,
  suggestApprovedTaskProfileInBackground,
} from "./background";
import { headerActor } from "../request";
import { statusChangeOptions } from "./status-change";

type TaskPatch = z.output<typeof UpdateTaskInputSchema>;

interface Change {
  readonly patch: TaskPatch;
  readonly previous: Task | null;
  readonly updated: Task;
}

function isFinishing(patch: TaskPatch): boolean {
  return patch.status === "archived" || patch.status === "done";
}

/** The task before the change, loaded only when a follow-up depends on it. */
async function previousTask(c: Context<AppEnv>, id: string, patch: TaskPatch): Promise<Task | null> {
  const needed =
    isFinishing(patch) ||
    patch.pendingApproval === null ||
    patch.parentId !== undefined ||
    patch.needsHuman === null;
  return needed ? c.get("storage").getTask(id) : null;
}

async function assertReparentAllowed(
  c: Context<AppEnv>,
  id: string,
  { patch, previous }: Pick<Change, "patch" | "previous">,
): Promise<void> {
  if (patch.parentId === undefined || !previous) return;
  const nextParentId = patch.parentId ?? undefined;
  if (nextParentId === previous.parentId) return;
  await assertHierarchyMutationAllowed(buildServiceDeps(c), { action: "reparent", taskId: id });
}

async function reconcileResolvedNeedsHuman(
  c: Context<AppEnv>,
  taskId: string,
  failureMessage: string,
): Promise<void> {
  const actor = headerActor(c) ?? c.get("user")?.displayName ?? "you";
  await reconcileUmbrellaAfterChildNeedsHumanResolved(buildServiceDeps(c), taskId, { actor }).catch(
    (error: unknown) => {
      console.error(failureMessage, { taskId, error });
    },
  );
}

function resolvesChildNeedsHuman({ patch, previous, updated }: Change): boolean {
  if (previous?.needsHuman === undefined) return false;
  if (patch.needsHuman === null && updated.needsHuman === undefined) return true;
  return isFinishing(patch) && previous.status !== patch.status;
}

async function afterApprovalOrArchive(c: Context<AppEnv>, { patch, previous, updated }: Change) {
  if (patch.pendingApproval === null && previous?.pendingApproval === true && !updated.pendingApproval) {
    await markTaskFeedbackApproved(c, updated.id);
    await suggestApprovedTaskProfileInBackground(c, updated.id);
  }
  if (patch.status === "archived" && previous?.status !== "archived") {
    await settleArchivedTaskInBackground(c, updated.id);
  }
}

async function afterHandBack(c: Context<AppEnv>, change: Change) {
  const { patch, previous, updated } = change;
  if (resolvesChildNeedsHuman(change)) {
    await reconcileResolvedNeedsHuman(c, updated.id, "reconciling umbrella after child needsHuman resolved failed");
  }
  if (isFinishing(patch) && previous?.status !== patch.status) {
    await handBackFinishedTaskInBackground(c, updated.id);
  }
  if (typeof patch.needsHuman === "string" && patch.needsHuman.trim().length > 0) {
    await handBackNeedsHumanTaskInBackground(c, updated.id);
  }
}

/** Applies a PATCH and runs the follow-ups: approval, archiving and umbrella hand-backs. */
export async function updateTaskWithFollowUps(
  c: Context<AppEnv>,
  id: string,
  patch: TaskPatch,
): Promise<Task> {
  const previous = await previousTask(c, id, patch);
  await assertReparentAllowed(c, id, { patch, previous });
  const options = await statusChangeOptions(c, { id, status: patch.status, context: "updateTask" });
  const updated = await c.get("storage").updateTask(id, patch, options);
  await afterApprovalOrArchive(c, { patch, previous, updated });
  await afterHandBack(c, { patch, previous, updated });
  return updated;
}

export async function completeTaskWithFollowUps(c: Context<AppEnv>, id: string): Promise<Task> {
  const options = await statusChangeOptions(c, { id, status: "done", context: "completeTask" });
  const completed = await c.get("storage").completeTask(id, options);
  if (completed.needsHuman !== undefined) {
    await reconcileResolvedNeedsHuman(c, completed.id, "reconciling umbrella after completing needsHuman child failed");
  }
  await handBackFinishedTaskInBackground(c, completed.id);
  return completed;
}
