import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  CreateCommentInputSchema,
  CreateTaskInputSchema,
  ImportHierarchyInputSchema,
  SaveCheckpointInputSchema,
  UpdateTaskInputSchema,
  buildMentionIndex,
  checkNewTaskStatus,
  hasMinimumOrgRole,
} from "@bitig/core";
import { ForbiddenRoleError } from "../auth";
import type { AppEnv } from "../index";
import { createTaskWithRole } from "../role-routing/service";
import { assertHierarchyMutationAllowed, getLegacyHierarchyInventory, importExplicitHierarchy } from "../t3/service";
import { buildServiceDeps } from "./t3";
import { uploadAttachment } from "./tasks/attachment-upload";
import { forwardCommentInBackground } from "./tasks/background";
import { completeTaskWithFollowUps, updateTaskWithFollowUps } from "./tasks/lifecycle";
import { HTTP_BAD_REQUEST, HTTP_CREATED, headerActor, rejectInvalid } from "./request";

export { handBackFinishedTaskInBackground, handBackNeedsHumanTaskInBackground } from "./tasks/background";

const HTTP_NO_CONTENT = 204;

/** A step index in a URL is plain decimal digits; anything else (signs, exponents, spaces) is refused. */
const STEP_INDEX_PATTERN = /^\d+$/;

export const tasksRouter = new Hono<AppEnv>()
  .get("/", async (c) => {
    const storage = c.get("storage");
    const projectId = c.req.query("projectId");
    const filter = projectId ? { projectId } : undefined;
    const tasks = await storage.getTasks(filter);
    return c.json(tasks);
  })
  .post("/", zValidator("json", CreateTaskInputSchema, rejectInvalid), async (c) => {
    const storage = c.get("storage");
    const input = c.req.valid("json");
    const actor = headerActor(c);
    await checkNewTaskStatus(storage, input, "saveTask");
    const task = await createTaskWithRole(buildServiceDeps(c), input, actor ? { actor } : undefined);
    return c.json(task, HTTP_CREATED);
  })
  .get("/hierarchy/inventory", async (c) => {
    const rawProjectId = c.req.query("projectId")?.trim();
    const projectId = rawProjectId && rawProjectId.length > 0 ? rawProjectId : undefined;
    const inventory = await getLegacyHierarchyInventory(buildServiceDeps(c), { projectId });
    return c.json(inventory);
  })
  .post("/hierarchy/import", zValidator("json", ImportHierarchyInputSchema, rejectInvalid), async (c) => {
    const role = c.get("orgRole");
    if (role && !hasMinimumOrgRole(role, "editor")) {
      throw new ForbiddenRoleError("Forbidden: editor role required to import explicit task hierarchy");
    }
    const actor = headerActor(c) ?? c.get("user")?.id;
    const result = await importExplicitHierarchy(
      buildServiceDeps(c),
      c.req.valid("json"),
      actor ? { actor } : undefined,
    );
    return c.json(result);
  })
  .get("/:id", async (c) => {
    const storage = c.get("storage");
    const id = c.req.param("id");
    const task = await storage.getTask(id);
    if (!task) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json(task);
  })
  .patch("/:id", zValidator("json", UpdateTaskInputSchema, rejectInvalid), async (c) =>
    c.json(await updateTaskWithFollowUps(c, c.req.param("id"), c.req.valid("json"))),
  )
  .delete("/:id", async (c) => {
    const storage = c.get("storage");
    const id = c.req.param("id");
    await assertHierarchyMutationAllowed(buildServiceDeps(c), { action: "delete", taskId: id });
    await storage.deleteTask(id);
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/:id/complete", async (c) => c.json(await completeTaskWithFollowUps(c, c.req.param("id"))))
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
    zValidator("json", CreateCommentInputSchema.omit({ taskId: true }), rejectInvalid),
    async (c) => {
      const storage = c.get("storage");
      const comment = await storage.addComment(
        { ...c.req.valid("json"), taskId: c.req.param("id") },
        { actor: headerActor(c) ?? "you" },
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
  .post("/:id/attachments", (c) => uploadAttachment(c, c.req.param("id")))
  .get("/:id/checkpoints", async (c) => {
    const storage = c.get("storage");
    return c.json(await storage.getCheckpoints(c.req.param("id")));
  })
  // Idempotent upsert of one step. Checkpoints are progress notes: this never touches the task's status,
  // approval or needs-human gates, which keep their own routes and checks.
  .put(
    "/:id/checkpoints/:step",
    zValidator("json", SaveCheckpointInputSchema.omit({ taskId: true, stepIndex: true }), rejectInvalid),
    async (c) => {
      const step = c.req.param("step");
      const stepIndex = STEP_INDEX_PATTERN.test(step) ? Number(step) : Number.NaN;
      if (!SaveCheckpointInputSchema.shape.stepIndex.safeParse(stepIndex).success) {
        return c.json(
          { error: "validation_error", details: [{ path: ["stepIndex"], message: "Invalid step index" }] },
          HTTP_BAD_REQUEST,
        );
      }
      const storage = c.get("storage");
      const actor = headerActor(c);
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
