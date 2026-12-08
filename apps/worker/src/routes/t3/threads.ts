import { Hono } from "hono";
import type { AppEnv } from "../../index";
import {
  CreateT3TaskDraftsInputSchema,
  DistillProjectT3ThreadInputSchema,
  ProjectProposalSchema,
  StartIdeaT3ThreadInputSchema,
  StartProjectT3ThreadInputSchema,
} from "@bitig/core";
import {
  createProjectFromConversation,
  createT3TaskDrafts,
  distillProjectT3Thread,
  launchIdeaThreadInT3,
  launchProjectThreadInT3,
  listProjectT3ThreadsLive,
  requestProjectDraft,
} from "../../t3/service";
import {
  buildServiceDeps,
  handleT3RouteError,
  HTTP_CREATED,
  jsonBody,
  readActor,
  readHostIdQuery,
  t3Store,
} from "./shared";

function readIncludeArchivedQuery(raw: string | undefined): boolean {
  const value = raw?.trim().toLowerCase();
  return value === "true" || value === "1";
}

export const threadsRouter = new Hono<AppEnv>()
  // Conversations without a project (#BIT-277). The `/threads/:threadId...` routes below share their
  // handlers with the project threads; a missing `:projectId` selects these.
  .get("/threads", async (c) => {
    const store = t3Store(c);
    const includeArchived = readIncludeArchivedQuery(c.req.query("includeArchived"));
    try {
      const [result, allThreads] = await Promise.all([
        listProjectT3ThreadsLive(buildServiceDeps(c), null, { includeArchived }),
        store.listProjectThreads(undefined, { includeArchived: true }),
      ]);
      const projectIds = new Set(allThreads.flatMap((thread) => (thread.projectId ? [thread.projectId] : [])));
      return c.json({ ...result, projectIds: [...projectIds] });
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/threads", jsonBody(StartIdeaT3ThreadInputSchema), async (c) => {
    const input = c.req.valid("json");
    try {
      const thread = await launchIdeaThreadInT3(buildServiceDeps(c), {
        prompt: input.prompt,
        modelSelection: input.modelSelection,
        actor: readActor(c),
      });
      return c.json(thread, HTTP_CREATED);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/threads/:threadId/project-draft", async (c) => {
    try {
      const thread = await requestProjectDraft(
        buildServiceDeps(c),
        c.req.param("threadId"),
        readHostIdQuery(c.req.query("hostId")),
      );
      return c.json(thread);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/threads/:threadId/project", jsonBody(ProjectProposalSchema), async (c) => {
    try {
      const created = await createProjectFromConversation(buildServiceDeps(c), c.req.param("threadId"), {
        proposal: c.req.valid("json"),
        hostId: readHostIdQuery(c.req.query("hostId")),
      });
      return c.json(created, HTTP_CREATED);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  // Project-level threads without a task (#BIT-127). `:projectId` is the Bitig project ID; the
  // sibling `GET /projects` lists the remote T3 projects instead.
  .get("/projects/:projectId/threads", async (c) => {
    const includeArchived = readIncludeArchivedQuery(c.req.query("includeArchived"));
    try {
      const result = await listProjectT3ThreadsLive(
        buildServiceDeps(c),
        c.req.param("projectId"),
        includeArchived ? { includeArchived: true } : undefined,
      );
      return c.json(result);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/projects/:projectId/threads", jsonBody(StartProjectT3ThreadInputSchema), async (c) => {
    const input = c.req.valid("json");
    const actor = readActor(c);
    try {
      const thread = await launchProjectThreadInT3(buildServiceDeps(c), {
        projectId: c.req.param("projectId"),
        prompt: input.prompt,
        mode: input.mode,
        workspaceStrategy: input.workspaceStrategy,
        modelSelection: input.modelSelection,
        actor,
      });
      return c.json(thread, HTTP_CREATED);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/projects/:projectId/threads/:threadId/distill", jsonBody(DistillProjectT3ThreadInputSchema), async (c) => {
    const input = c.req.valid("json");
    try {
      const thread = await distillProjectT3Thread(
        buildServiceDeps(c),
        c.req.param("projectId"),
        c.req.param("threadId"),
        {
          hostId: readHostIdQuery(c.req.query("hostId")),
          archive: input.archive,
        },
      );
      return c.json(thread);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/projects/:projectId/threads/:threadId/task-drafts", jsonBody(CreateT3TaskDraftsInputSchema), async (c) => {
    try {
      const thread = await createT3TaskDrafts(buildServiceDeps(c), c.req.param("projectId"), c.req.param("threadId"), {
        distilledAt: c.req.valid("json").distilledAt,
        user: c.get("user"),
        hostId: readHostIdQuery(c.req.query("hostId")),
      });
      return c.json(thread);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  });
