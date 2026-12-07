import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  CreateCommentInputSchema,
  CreateTaskInputSchema,
  ImportHierarchyInputSchema,
  SaveCheckpointInputSchema,
  UpdateTaskInputSchema,
  ValidationError,
  buildMentionIndex,
  checkNewTaskStatus,
  checkStatusChange,
  decodeBase64,
  hasMinimumOrgRole,
  type Comment,
  type OperationOptions,
} from "@bitig/core";
import type { Context } from "hono";
import { ForbiddenRoleError } from "../auth";
import type { AppEnv } from "../index";
import { runInBackground } from "../background";
import {
  assertHierarchyMutationAllowed,
  forwardCommentToT3Run,
  getLegacyHierarchyInventory,
  handBackCompletedChildTask,
  handBackNeedsHumanChildTask,
  importExplicitHierarchy,
  reconcileUmbrellaAfterChildNeedsHumanResolved,
  resolveEffectiveHierarchyMode,
  settleTaskT3Run,
  suggestTaskRunProfile,
} from "../t3/service";
import { markTaskFeedbackApproved } from "./feedback";
import { buildServiceDeps } from "./t3";
import { createTaskWithRole } from "../role-routing/service";

const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;

/**
 * Suggests a run profile via the organisation's AI router when a task is approved and has no profile (#BIT-187).
 * Approval never fails because of the router: errors are logged with context.
 */
async function suggestApprovedTaskProfileInBackground(c: Context<AppEnv>, taskId: string): Promise<void> {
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
async function forwardCommentInBackground(c: Context<AppEnv>, comment: Comment): Promise<void> {
  const isHumanSession =
    Boolean(c.get("user")) &&
    comment.authorType === "human" &&
    !c.req.header("X-Bitig-Agent");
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
async function settleArchivedTaskInBackground(c: Context<AppEnv>, taskId: string): Promise<void> {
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
  const work = handBackCompletedChildTask(buildServiceDeps(c), taskId).then(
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

/** A step index in a URL is plain decimal digits; anything else (signs, exponents, spaces) is refused. */
const STEP_INDEX_PATTERN = /^\d+$/;

/** Query flag a person sets, after confirming, to start or complete a task despite unfinished dependencies. */
const OVERRIDE_BLOCKED_PARAM = "overrideBlocked";

/**
 * Options for a status change by a person: the actor header, and the blockers they overrode.
 * Without `?overrideBlocked=true` a blocked change is refused, so the dashboard can confirm first.
 */
async function statusChangeOptions(
  c: Context<AppEnv>,
  id: string,
  status: Parameters<typeof checkStatusChange>[2] | undefined,
  context: string,
  dependsOn?: readonly string[] | null,
): Promise<OperationOptions> {
  const actor = c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent");
  if (status === undefined) {
    return actor ? { actor } : {};
  }
  const storage = c.get("storage");
  let effectiveDependsOn = dependsOn;
  const serviceDeps = buildServiceDeps(c);
  const run = await serviceDeps.store.getAgentRunByTaskId(id).catch(() => null);
  const parentTaskId = run?.parentTaskId;
  if (parentTaskId && resolveEffectiveHierarchyMode(serviceDeps, run) === "legacy") {
    if (effectiveDependsOn !== undefined) {
      effectiveDependsOn = effectiveDependsOn
        ? effectiveDependsOn.filter((depId) => depId !== parentTaskId)
        : effectiveDependsOn;
    } else {
      const task = await storage.getTask(id);
      if (task?.dependsOn?.includes(parentTaskId)) {
        effectiveDependsOn = task.dependsOn.filter((depId) => depId !== parentTaskId);
      }
    }
  }
  const overrideBlockedBy = await checkStatusChange(storage, id, status, context, {
    overrideBlocked: c.req.query(OVERRIDE_BLOCKED_PARAM) === "true",
    dependsOn: effectiveDependsOn,
  });
  return {
    ...(actor ? { actor } : {}),
    ...(overrideBlockedBy.length > 0 ? { overrideBlockedBy } : {}),
  };
}

export const tasksRouter = new Hono<AppEnv>()
  .get("/", async (c) => {
    const storage = c.get("storage");
    const projectId = c.req.query("projectId");
    const filter = projectId ? { projectId } : undefined;
    const tasks = await storage.getTasks(filter);
    return c.json(tasks);
  })
  .post(
    "/",
    zValidator("json", CreateTaskInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const storage = c.get("storage");
      const input = c.req.valid("json");
      const actor = c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent");
      await checkNewTaskStatus(storage, input, "saveTask");
      const task = await createTaskWithRole(buildServiceDeps(c), input, actor ? { actor } : undefined);
      return c.json(task, HTTP_CREATED);
    },
  )
  .get("/hierarchy/inventory", async (c) => {
    const rawProjectId = c.req.query("projectId")?.trim();
    const projectId = rawProjectId && rawProjectId.length > 0 ? rawProjectId : undefined;
    const inventory = await getLegacyHierarchyInventory(buildServiceDeps(c), { projectId });
    return c.json(inventory);
  })
  .post(
    "/hierarchy/import",
    zValidator("json", ImportHierarchyInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const role = c.get("orgRole");
      if (role && !hasMinimumOrgRole(role, "editor")) {
        throw new ForbiddenRoleError("Forbidden: editor role required to import explicit task hierarchy");
      }
      const actor = c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent") ?? c.get("user")?.id;
      const result = await importExplicitHierarchy(
        buildServiceDeps(c),
        c.req.valid("json"),
        actor ? { actor } : undefined,
      );
      return c.json(result);
    },
  )
  .get("/:id", async (c) => {
    const storage = c.get("storage");
    const id = c.req.param("id");
    const task = await storage.getTask(id);
    if (!task) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json(task);
  })
  .patch(
    "/:id",
    zValidator("json", UpdateTaskInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const storage = c.get("storage");
      const id = c.req.param("id");
      const patch = c.req.valid("json");
      const finishing = patch.status === "archived" || patch.status === "done";
      const approving = patch.pendingApproval === null;
      const reparenting = patch.parentId !== undefined;
      const settingNeedsHuman = typeof patch.needsHuman === "string" && patch.needsHuman.trim().length > 0;
      const clearingNeedsHuman = patch.needsHuman === null;
      const previous =
        finishing || approving || reparenting || clearingNeedsHuman ? await storage.getTask(id) : null;
      if (reparenting && previous) {
        const nextParentId = patch.parentId === null ? undefined : patch.parentId;
        if (nextParentId !== previous.parentId) {
          await assertHierarchyMutationAllowed(buildServiceDeps(c), { action: "reparent", taskId: id });
        }
      }
      const updated = await storage.updateTask(id, patch, await statusChangeOptions(c, id, patch.status, "updateTask"));
      if (approving && previous?.pendingApproval === true && !updated.pendingApproval) {
        await markTaskFeedbackApproved(c, updated.id);
        await suggestApprovedTaskProfileInBackground(c, updated.id);
      }
      if (patch.status === "archived" && previous?.status !== "archived") {
        await settleArchivedTaskInBackground(c, updated.id);
      }
      const resolvedChildNeedsHuman =
        (clearingNeedsHuman && previous?.needsHuman !== undefined && updated.needsHuman === undefined) ||
        (finishing && previous?.status !== patch.status && previous?.needsHuman !== undefined);
      if (resolvedChildNeedsHuman) {
        const actor =
          c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent") ?? c.get("user")?.displayName ?? "you";
        await reconcileUmbrellaAfterChildNeedsHumanResolved(buildServiceDeps(c), updated.id, { actor }).catch(
          (error: unknown) => {
            console.error("reconciling umbrella after child needsHuman resolved failed", {
              taskId: updated.id,
              error,
            });
          },
        );
      }
      if (finishing && previous?.status !== patch.status) {
        await handBackFinishedTaskInBackground(c, updated.id);
      }
      if (settingNeedsHuman) {
        await handBackNeedsHumanTaskInBackground(c, updated.id);
      }
      return c.json(updated);
    },
  )
  .delete("/:id", async (c) => {
    const storage = c.get("storage");
    const id = c.req.param("id");
    await assertHierarchyMutationAllowed(buildServiceDeps(c), { action: "delete", taskId: id });
    await storage.deleteTask(id);
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/:id/complete", async (c) => {
    const storage = c.get("storage");
    const id = c.req.param("id");
    const completed = await storage.completeTask(id, await statusChangeOptions(c, id, "done", "completeTask"));
    if (completed.needsHuman !== undefined) {
      const actor =
        c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent") ?? c.get("user")?.displayName ?? "you";
      await reconcileUmbrellaAfterChildNeedsHumanResolved(buildServiceDeps(c), completed.id, { actor }).catch(
        (error: unknown) => {
          console.error("reconciling umbrella after completing needsHuman child failed", {
            taskId: completed.id,
            error,
          });
        },
      );
    }
    await handBackFinishedTaskInBackground(c, completed.id);
    return c.json(completed);
  })
  // Mention links, derived on read: what the task mentions (text and comments) and who mentions it.
  .get("/:id/links", async (c) => {
    const storage = c.get("storage");
    const id = c.req.param("id");
    const task = await storage.getTask(id);
    if (!task) {
      return c.json({ error: "not_found" }, 404);
    }
    const [comments, tasks, projects] = await Promise.all([
      storage.getComments(id),
      storage.getTasks(),
      storage.getProjects(),
    ]);
    return c.json(buildMentionIndex(tasks, projects).linksFor(task, comments));
  })
  .get("/:id/comments", async (c) => {
    const storage = c.get("storage");
    const comments = await storage.getComments(c.req.param("id"));
    return c.json(comments);
  })
  .post(
    "/:id/comments",
    zValidator("json", CreateCommentInputSchema.omit({ taskId: true }), (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      const storage = c.get("storage");
      const comment = await storage.addComment(
        { ...c.req.valid("json"), taskId: c.req.param("id") },
        { actor: c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent") ?? "you" },
      );
      await forwardCommentInBackground(c, comment);
      return c.json(comment, HTTP_CREATED);
    },
  )
  .get("/:id/attachments", async (c) => {
    const storage = c.get("storage");
    const attachments = await storage.getAttachments(c.req.param("id"));
    return c.json(attachments);
  })
  .post("/:id/attachments", async (c) => {
    const storage = c.get("storage");
    const taskId = c.req.param("id");
    const actor = c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent");
    const contentType = c.req.header("content-type")?.toLowerCase() ?? "";

    if (contentType.includes("multipart/form-data")) {
      const formData = await c.req.formData().catch((err: unknown) => {
        throw new ValidationError("addAttachment", [{ code: "custom", path: ["file"], message: "Invalid multipart form data", input: String(err) }]);
      });
      const fileEntry = formData.get("file");
      if (!(fileEntry instanceof File)) {
        return c.json(
          { error: "validation_error", details: [{ path: ["file"], message: "Expected a file field" }] },
          HTTP_BAD_REQUEST,
        );
      }
      const nameOverride = formData.get("name");
      const name = typeof nameOverride === "string" && nameOverride.trim().length > 0 ? nameOverride : fileEntry.name;
      const bytes = new Uint8Array(await fileEntry.arrayBuffer());
      const attachment = await storage.addAttachment(
        {
          taskId,
          name,
          ...(fileEntry.type ? { mimeType: fileEntry.type } : {}),
          data: bytes,
        },
        actor ? { actor } : undefined,
      );
      return c.json(attachment, HTTP_CREATED);
    }

    const body = (await c.req.json().catch(() => null)) as
      | { name?: unknown; mimeType?: unknown; data?: unknown; content?: unknown }
      | null;
    if (!body || typeof body !== "object") {
      return c.json(
        { error: "validation_error", details: [{ path: [], message: "Expected JSON object" }] },
        HTTP_BAD_REQUEST,
      );
    }
    const name = typeof body.name === "string" ? body.name : "";
    const mimeType = typeof body.mimeType === "string" ? body.mimeType : undefined;
    let payload: Uint8Array | string;
    if (typeof body.content === "string") {
      payload = body.content;
    } else if (typeof body.data === "string") {
      payload = decodeBase64(body.data, "addAttachment");
    } else {
      return c.json(
        { error: "validation_error", details: [{ path: ["data"], message: "Expected base64 data or text content" }] },
        HTTP_BAD_REQUEST,
      );
    }

    const attachment = await storage.addAttachment(
      {
        taskId,
        name,
        ...(mimeType !== undefined ? { mimeType } : {}),
        data: payload,
      },
      actor ? { actor } : undefined,
    );
    return c.json(attachment, HTTP_CREATED);
  })
  .get("/:id/checkpoints", async (c) => {
    const storage = c.get("storage");
    return c.json(await storage.getCheckpoints(c.req.param("id")));
  })
  // Idempotent upsert of one step. Checkpoints are progress notes: this never touches the task's status,
  // approval or needs-human gates, which keep their own routes and checks.
  .put(
    "/:id/checkpoints/:step",
    zValidator(
      "json",
      SaveCheckpointInputSchema.omit({ taskId: true, stepIndex: true }),
      (result, c) => {
        if (!result.success) {
          return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
        }
        return undefined;
      },
    ),
    async (c) => {
      const step = c.req.param("step");
      const stepIndex = STEP_INDEX_PATTERN.test(step) ? Number(step) : Number.NaN;
      if (!SaveCheckpointInputSchema.shape.stepIndex.safeParse(stepIndex).success) {
        return c.json({ error: "validation_error", details: [{ path: ["stepIndex"], message: "Invalid step index" }] }, HTTP_BAD_REQUEST);
      }
      const storage = c.get("storage");
      const actor = c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent");
      const checkpoint = await storage.saveCheckpoint(
        {
          ...c.req.valid("json"),
          taskId: c.req.param("id"),
          stepIndex,
        },
        actor ? { actor } : undefined,
      );
      return c.json(checkpoint);
    },
  );
