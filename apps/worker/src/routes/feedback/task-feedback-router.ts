import { IdSchema, NotFoundError } from "@bitig/core";
import { Hono, type Context } from "hono";
import type { AppEnv } from "../../index";
import { HTTP_BAD_REQUEST, HTTP_NOT_FOUND } from "./constants";
import {
  assertFeedbackRole,
  assertValidId,
  createScopedFeedbackStore,
  resolveFeedbackActor,
  reviewedByOption,
} from "./context";
import { formatTaskFeedbackEntryResponse } from "./format";
import {
  markTaskFeedbackSpam,
  mergeTaskFeedback,
  rejectTaskFeedback,
} from "./task-feedback-actions";
import { MergeTaskFeedbackInputSchema, jsonBody } from "./validation";

/**
 * Marks any `feedback_entries` row linked to `taskId` as `"approved"` when a person
 * approves the task (`pendingApproval: null`). Silently no-ops when the task has no
 * feedback entry or when a custom test storage factory without D1 tables is active.
 */
export async function markTaskFeedbackApproved(
  c: Context<AppEnv>,
  taskId: string,
): Promise<void> {
  if (c.get("customStorageFactory")) {
    return;
  }
  try {
    const store = createScopedFeedbackStore(c);
    const entry = await store.getEntryByTaskId(taskId, {
      signal: c.req.raw.signal,
    });
    if (!entry) {
      return;
    }
    const actor = resolveFeedbackActor(c);
    await store.setEntryOutcome(entry.id, "approved", {
      ...reviewedByOption(actor),
      signal: c.req.raw.signal,
    });
  } catch (err) {
    if (err instanceof NotFoundError) {
      return;
    }
    // Non-feedback test databases without feedback_entries should not fail task approval
    console.warn("markTaskFeedbackApproved skipped", { taskId, error: err });
  }
}

export const taskFeedbackRouter = new Hono<AppEnv>()
  .get("/:id/feedback", async (c) => {
    assertFeedbackRole(c, "viewer");
    const id = c.req.param("id");
    if (!IdSchema.safeParse(id).success) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
    const task = await c.get("storage").getTask(id);
    if (!task) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
    const store = createScopedFeedbackStore(c);
    const entry = await store.getEntryByTaskId(task.id, {
      signal: c.req.raw.signal,
    });
    if (!entry) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
    const form = await store.getForm(entry.formId, {
      signal: c.req.raw.signal,
    });
    return c.json(formatTaskFeedbackEntryResponse(entry, form));
  })
  .post("/:id/feedback/merge", jsonBody(MergeTaskFeedbackInputSchema), async (c) => {
    assertFeedbackRole(c, "editor");
    const id = c.req.param("id");
    assertValidId("task", id);
    const { taskId: targetTaskId } = c.req.valid("json");
    if (targetTaskId === id) {
      return c.json(
        {
          error: "validation_error",
          message: "Cannot merge a feedback task into itself",
        },
        HTTP_BAD_REQUEST,
      );
    }
    return mergeTaskFeedback(c, id, targetTaskId);
  })
  .post("/:id/feedback/reject", async (c) => {
    assertFeedbackRole(c, "editor");
    const id = c.req.param("id");
    assertValidId("task", id);
    return rejectTaskFeedback(c, id);
  })
  .post("/:id/feedback/spam", async (c) => {
    assertFeedbackRole(c, "editor");
    const id = c.req.param("id");
    assertValidId("task", id);
    return markTaskFeedbackSpam(c, id);
  });
