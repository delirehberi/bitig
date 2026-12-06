import { Hono } from "hono";
import { IdSchema, NotFoundError } from "@bitig/core";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { HTTP_NO_CONTENT, HTTP_NOT_FOUND } from "./constants";
import {
  assertFeedbackRole,
  assertValidId,
  createScopedFeedbackStore,
  requireProject,
} from "./context";
import { createFormForProject, formatFormList, formatFormWithPendingCount } from "./forms-shared";
import {
  BlockFeedbackIpBodySchema,
  CreateFeedbackFormBodySchema,
  UpdateFeedbackFormInputSchema,
  jsonBody,
} from "./validation";

async function listFeedbackForms(c: Context<AppEnv>, rawProjectId: string | undefined) {
  const projectId = rawProjectId?.trim();
  const hasProjectFilter = projectId !== undefined && projectId !== "";
  if (hasProjectFilter) {
    await requireProject(c, projectId);
  }
  const store = createScopedFeedbackStore(c);
  const forms = await store.listForms(hasProjectFilter ? { projectId } : undefined, {
    signal: c.req.raw.signal,
  });
  return c.json(await formatFormList(c, store, forms));
}

async function getFeedbackForm(c: Context<AppEnv>, id: string) {
  if (!IdSchema.safeParse(id).success) {
    return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
  }
  const store = createScopedFeedbackStore(c);
  const form = await store.getForm(id, { signal: c.req.raw.signal });
  if (!form) {
    return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
  }
  return c.json(await formatFormWithPendingCount(c, store, form));
}

async function setFormIpBlocked(
  c: Context<AppEnv>,
  id: string,
  change: { readonly ipHash: string; readonly blocked: boolean },
) {
  assertFeedbackRole(c, "editor");
  assertValidId("feedback_form", id);
  const store = createScopedFeedbackStore(c);
  const options = { signal: c.req.raw.signal };
  const updated = change.blocked
    ? await store.blockIpHash(id, change.ipHash, options)
    : await store.unblockIpHash(id, change.ipHash, options);
  return c.json(await formatFormWithPendingCount(c, store, updated));
}

/** Organisation-wide feedback form routes, mounted under `/api/feedback-forms`. */
export const feedbackFormsRouter = new Hono<AppEnv>()
  .get("/", (c) => {
    assertFeedbackRole(c, "viewer");
    return listFeedbackForms(c, c.req.query("projectId"));
  })
  .post("/", jsonBody(CreateFeedbackFormBodySchema), async (c) => {
    assertFeedbackRole(c, "editor");
    const input = c.req.valid("json");
    const project = await c.get("storage").getProject(input.projectId);
    if (!project) {
      throw new NotFoundError("project", input.projectId);
    }
    return createFormForProject(c, project.id, input);
  })
  .get("/:id", (c) => {
    assertFeedbackRole(c, "viewer");
    return getFeedbackForm(c, c.req.param("id"));
  })
  .patch("/:id", jsonBody(UpdateFeedbackFormInputSchema), async (c) => {
    assertFeedbackRole(c, "editor");
    const id = c.req.param("id");
    assertValidId("feedback_form", id);
    const store = createScopedFeedbackStore(c);
    const updated = await store.updateForm(id, c.req.valid("json"), {
      signal: c.req.raw.signal,
    });
    return c.json(await formatFormWithPendingCount(c, store, updated));
  })
  .delete("/:id", async (c) => {
    assertFeedbackRole(c, "editor");
    const id = c.req.param("id");
    assertValidId("feedback_form", id);
    const store = createScopedFeedbackStore(c);
    await store.deleteForm(id, { signal: c.req.raw.signal });
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/:id/rotate", async (c) => {
    assertFeedbackRole(c, "editor");
    const id = c.req.param("id");
    assertValidId("feedback_form", id);
    const store = createScopedFeedbackStore(c);
    const rotated = await store.rotatePublicId(id, {
      signal: c.req.raw.signal,
    });
    return c.json(await formatFormWithPendingCount(c, store, rotated));
  })
  .post("/:id/block-ip", jsonBody(BlockFeedbackIpBodySchema), (c) => {
    const { ipHash } = c.req.valid("json");
    return setFormIpBlocked(c, c.req.param("id"), { ipHash, blocked: true });
  })
  .post("/:id/unblock-ip", jsonBody(BlockFeedbackIpBodySchema), (c) => {
    const { ipHash } = c.req.valid("json");
    return setFormIpBlocked(c, c.req.param("id"), { ipHash, blocked: false });
  });
