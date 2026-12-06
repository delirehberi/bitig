import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { assertFeedbackRole, createScopedFeedbackStore, requireProject } from "./context";
import { createFormForProject, formatFormList } from "./forms-shared";
import { CreateProjectFeedbackFormBodySchema, jsonBody } from "./validation";

/** Project-scoped feedback form routes, mounted under `/api/projects`. */
export const projectFeedbackFormsRouter = new Hono<AppEnv>()
  .get("/:id/feedback-forms", async (c) => {
    assertFeedbackRole(c, "viewer");
    const project = await requireProject(c, c.req.param("id"));
    const store = createScopedFeedbackStore(c);
    const forms = await store.listFormsByProject(project.id, {
      signal: c.req.raw.signal,
    });
    return c.json(await formatFormList(c, store, forms));
  })
  .post("/:id/feedback-forms", jsonBody(CreateProjectFeedbackFormBodySchema), async (c) => {
    assertFeedbackRole(c, "editor");
    const project = await requireProject(c, c.req.param("id"));
    return createFormForProject(c, project.id, c.req.valid("json"));
  });
