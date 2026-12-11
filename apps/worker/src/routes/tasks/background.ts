import type { Comment } from "@bitig/core";
import type { Context } from "hono";
import { runInBackground } from "../../background";
import type { AppEnv } from "../../index";
import {
  forwardCommentToT3Run,
  handBackCompletedChildTask,
  handBackNeedsHumanChildTask,
  markUmbrellaMergedToBase,
  settleTaskT3Run,
  suggestTaskRunProfile,
} from "../../t3/service";
import { buildServiceDeps } from "../t3";

/**
 * Suggests a run profile via the organisation's AI router when a task is approved and has no profile (#BIT-187).
 * Approval never fails because of the router: errors are logged with context.
 */
export async function suggestApprovedTaskProfileInBackground(c: Context<AppEnv>, taskId: string): Promise<void> {
  if (c.get("customStorageFactory")) {
    return;
  }
  const actor = c.get("user")?.id ?? c.req.header("X-Bitig-Actor") ?? "router";
  const work = suggestTaskRunProfile(buildServiceDeps(c), taskId, {
    actor,
    onlyWhenUnprofiled: true,
    cache: caches.default,
  }).then(
    () => undefined,
    (error: unknown) => {
      console.error("suggesting run profile for approved task failed", { taskId, error });
    },
  );
  await runInBackground(c, work);
}

/**
 * Forwards a new comment to the task's T3 thread (#BIT-112, #BIT-166). Comment creation never fails
 * because of T3: errors are logged with context. On Workers this runs after the response via `waitUntil`;
 * without an execution context (e.g. `app.request` in tests) it is awaited instead.
 */
export async function forwardCommentInBackground(c: Context<AppEnv>, comment: Comment): Promise<void> {
  const isHumanSession = Boolean(c.get("user")) && comment.authorType === "human" && !c.req.header("X-Bitig-Agent");
  const actor = c.req.header("X-Bitig-Actor") ?? comment.author ?? "you";
  const work = forwardCommentToT3Run(buildServiceDeps(c), comment, {
    allowCommandLaunch: isHumanSession,
    actor,
  }).then(
    () => undefined,
    (error: unknown) => {
      console.error("forwarding comment to T3 run failed", { commentId: comment.id, taskId: comment.taskId, error });
    },
  );
  await runInBackground(c, work);
}

/**
 * Marks the task's T3 thread as settled when the task transitions to `archived` (#BIT-117).
 * Archiving a task never fails because of T3: errors are logged with context.
 */
export async function settleArchivedTaskInBackground(c: Context<AppEnv>, taskId: string): Promise<void> {
  const work = settleTaskT3Run(buildServiceDeps(c), taskId).then(
    () => undefined,
    (error: unknown) => {
      console.error("settling T3 run for archived task failed", { taskId, error });
    },
  );
  await runInBackground(c, work);
}

/**
 * Resumes an umbrella task's T3 session that waits on this task once it is done or archived
 * (#BIT-141). The task change never fails because of T3: errors are logged with context.
 */
export async function handBackFinishedTaskInBackground(c: Context<AppEnv>, taskId: string): Promise<void> {
  const deps = buildServiceDeps(c);
  const work = Promise.all([
    handBackCompletedChildTask(deps, taskId),
    markUmbrellaMergedToBase(deps, taskId).catch((error: unknown) => {
      console.error("recording umbrella merged-to-base watermark failed", { taskId, error });
    }),
  ]).then(
    () => undefined,
    (error: unknown) => {
      console.error("handing a finished child task back to its umbrella T3 session failed", { taskId, error });
    },
  );
  await runInBackground(c, work);
}

/**
 * Marks a child task that set `needsHuman` as ended (`needs_human`) in `agent_run_children` (#BIT-189)
 * and resumes its umbrella session once every child in the batch has ended.
 */
export async function handBackNeedsHumanTaskInBackground(c: Context<AppEnv>, taskId: string): Promise<void> {
  const work = handBackNeedsHumanChildTask(buildServiceDeps(c), taskId).then(
    () => undefined,
    (error: unknown) => {
      console.error("handing a needsHuman child task back to its umbrella T3 session failed", { taskId, error });
    },
  );
  await runInBackground(c, work);
}
