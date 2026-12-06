import { Hono } from "hono";
import type { AppEnv } from "../../index";
import {
  CheckHostFolderInputSchema,
  NotFoundError,
  RegisterHostFolderInputSchema,
  UpsertT3IdeasWorkspaceInputSchema,
  UpsertT3ProjectMappingInputSchema,
} from "@bitig/core";
import { checkHostFolder, registerHostFolder, unregisterHostFolder } from "../../t3/host-folders";
import {
  buildHostFolderDeps,
  hostFolderErrorResponse,
  HTTP_BAD_REQUEST,
  HTTP_CREATED,
  HTTP_NO_CONTENT,
  HTTP_OK,
  jsonBody,
  requireOrgOwner,
  t3Store,
} from "./shared";

const FORCE_QUERY_VALUES = new Set(["true", "false"]);

export const mappingsRouter = new Hono<AppEnv>()
  .post(
    "/host-folders/check",
    jsonBody(CheckHostFolderInputSchema),
    async (c) => {
      requireOrgOwner(c);
      const { workspaceRoot, hostId } = c.req.valid("json");
      try {
        const result = await checkHostFolder(buildHostFolderDeps(c), workspaceRoot, hostId);
        return c.json(result);
      } catch (err) {
        return hostFolderErrorResponse(err, c);
      }
    },
  )
  .put(
    "/projects/:projectId/host-folder",
    jsonBody(RegisterHostFolderInputSchema),
    async (c) => {
      requireOrgOwner(c);
      const { workspaceRoot, hostId } = c.req.valid("json");
      try {
        const result = await registerHostFolder(
          buildHostFolderDeps(c),
          c.req.param("projectId"),
          workspaceRoot,
          hostId,
        );
        return c.json(result, result.created ? HTTP_CREATED : HTTP_OK);
      } catch (err) {
        return hostFolderErrorResponse(err, c);
      }
    },
  )
  .delete("/projects/:projectId/host-folder", async (c) => {
    requireOrgOwner(c);
    const force = c.req.query("force");
    if (force !== undefined && !FORCE_QUERY_VALUES.has(force)) {
      return c.json(
        { error: "validation_error", message: "force must be true or false" },
        HTTP_BAD_REQUEST,
      );
    }
    try {
      const result = await unregisterHostFolder(buildHostFolderDeps(c), c.req.param("projectId"), {
        force: force === "true",
      });
      return c.json(result);
    } catch (err) {
      return hostFolderErrorResponse(err, c);
    }
  })
  .get("/mappings", async (c) => {
    const store = t3Store(c);
    const mappings = await store.listProjectMappings();
    return c.json({ mappings });
  })
  .put(
    "/mappings/:projectId",
    jsonBody(UpsertT3ProjectMappingInputSchema),
    async (c) => {
      const projectId = c.req.param("projectId");
      requireOrgOwner(c);
      const storage = c.get("storage");
      const project = await storage.getProject(projectId);
      if (!project) {
        throw new NotFoundError("project", projectId);
      }
      const { hostId, t3ProjectId, t3ProjectTitle, workspaceRoot } = c.req.valid("json");
      const store = t3Store(c);
      const existing = await store.getProjectMapping(projectId);
      const host = await store.getConnection(hostId ?? existing?.hostId);
      if (!host) {
        throw new NotFoundError("t3_host", hostId ?? "unconnected");
      }
      if (existing && (existing.hostId !== host.id || existing.t3ProjectId !== t3ProjectId)) {
        await store.assertProjectIdle(projectId);
      }
      const mapping = await store.upsertProjectMapping({
        projectId,
        hostId: host.id,
        t3ProjectId,
        t3ProjectTitle,
        ...(workspaceRoot !== undefined ? { workspaceRoot } : {}),
      });
      return c.json(mapping);
    },
  )
  .delete("/mappings/:projectId", async (c) => {
    requireOrgOwner(c);
    const projectId = c.req.param("projectId");
    const store = t3Store(c);
    await store.deleteProjectMapping(projectId);
    return c.body(null, HTTP_NO_CONTENT);
  })
  // The T3 project that conversations without a Bitig project run in (#BIT-277).
  .get("/ideas-workspace", async (c) => {
    const store = t3Store(c);
    return c.json({ workspace: (await store.getIdeasWorkspace()) ?? null });
  })
  .put(
    "/ideas-workspace",
    jsonBody(UpsertT3IdeasWorkspaceInputSchema),
    async (c) => {
      requireOrgOwner(c);
      const store = t3Store(c);
      return c.json(await store.saveIdeasWorkspace(c.req.valid("json")));
    },
  )
  .delete("/ideas-workspace", async (c) => {
    requireOrgOwner(c);
    await t3Store(c).deleteIdeasWorkspace();
    return c.body(null, HTTP_NO_CONTENT);
  });
