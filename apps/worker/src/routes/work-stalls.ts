import { Hono } from "hono";
import type { Context } from "hono";
import { taskCode, type WorkStall, type WorkStallAction, workStallActions } from "@bitig/core";
import { D1WorkStallStore } from "@bitig/storage-d1";
import type { AppEnv } from "../index";
import { RunControlConflict } from "../t3/run-control-conflict";
import { actOnWorkStall } from "../work-stall/actions";
import { workStallThresholds } from "../work-stall/snapshot";
import { handleT3RouteError } from "./t3";
import { workQueueRequestScope, type WorkQueueRequestScope } from "./work-queue";

const HTTP_CONFLICT = 409;

interface WorkStallView extends WorkStall {
  readonly actions: readonly WorkStallAction[];
  readonly taskCode?: string | undefined;
  readonly taskTitle?: string | undefined;
}

async function toViews({ deps }: WorkQueueRequestScope, stalls: readonly WorkStall[]): Promise<WorkStallView[]> {
  if (stalls.length === 0) return [];
  const [tasks, projects] = await Promise.all([deps.t3.storage.getTasks(), deps.t3.storage.getProjects()]);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const projectById = new Map(projects.map((project) => [project.id, project]));
  return stalls.map((stall) => {
    const task = stall.taskId ? taskById.get(stall.taskId) : undefined;
    const code = task && taskCode(task, projectById.get(task.projectId));
    return {
      ...stall,
      actions: stall.clearedAt === null ? workStallActions(stall) : [],
      ...(code ? { taskCode: code } : {}),
      ...(task ? { taskTitle: task.title } : {}),
    };
  });
}

function actionHandler(action: WorkStallAction) {
  return async (c: Context<AppEnv>): Promise<Response> => {
    const scope = workQueueRequestScope(c);
    if (scope instanceof Response) return scope;
    const { actor, deps, orgId } = scope;
    const thresholds = workStallThresholds(c.get("config"));
    try {
      const stall = await actOnWorkStall(
        { ...deps, db: c.env.DB, orgId, thresholds },
        { stallId: c.req.param("id") ?? "", action, actor, signal: c.req.raw.signal },
      );
      const [view] = await toViews(scope, [stall]);
      return c.json(view);
    } catch (error) {
      if (error instanceof RunControlConflict) {
        return c.json({ error: "work_stall_conflict", message: error.message }, HTTP_CONFLICT);
      }
      return handleT3RouteError(error, c);
    }
  };
}

/** `GET /api/work-stalls` and `POST /api/work-stalls/:id/{restart,skip,remove}` (#BIT-456). */
export const workStallsRouter = new Hono<AppEnv>()
  .get("/", async (c) => {
    const scope = workQueueRequestScope(c);
    if (scope instanceof Response) return scope;
    return c.json(await toViews(scope, await new D1WorkStallStore(c.env.DB, scope.orgId).listOpen()));
  })
  .post("/:id/restart", actionHandler("restart"))
  .post("/:id/skip", actionHandler("skip"))
  .post("/:id/remove", actionHandler("remove"));
