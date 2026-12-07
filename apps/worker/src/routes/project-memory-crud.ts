import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  CreateProjectMemoryInputSchema,
  NotFoundError,
  ProjectBriefEditInputSchema,
  ProjectMemoryKindSchema,
  ProjectMemoryStatusSchema,
  ResolveProjectMemoryContradictionInputSchema,
  UpdateProjectMemoryInputSchema,
  hasMinimumOrgRole,
  isProjectBriefStale,
  type ProjectMemoryEntry,
} from "@bitig/core";
import { D1ProjectBriefStore, D1ProjectMemoryStore, type ProjectMemoryListFilters } from "@bitig/storage-d1";
import type { AppEnv } from "../app-env";
import { ForbiddenRoleError } from "../auth";
import {
  deleteProjectMemoryVector,
  upsertProjectMemoryVector,
  type ProjectMemoryVectorBindings,
} from "../project-memory/vector-index";

const HTTP_CREATED = 201;
const HTTP_NO_CONTENT = 204;
const HTTP_BAD_REQUEST = 400;
const KEYWORD_FALLBACK_LIMIT = 50;

function isAgentRequest(c: Context<AppEnv>): boolean {
  return Boolean(c.get("agentRun")) || Boolean(c.req.header("X-Bitig-Agent"));
}

function requireEditor(c: Context<AppEnv>, action: string): void {
  const role = c.get("orgRole");
  if (!role || !hasMinimumOrgRole(role, "editor")) {
    throw new ForbiddenRoleError(`Forbidden: editor role required to ${action}`);
  }
}

function requireHumanEditor(c: Context<AppEnv>, action: string): void {
  requireEditor(c, action);
  if (isAgentRequest(c)) {
    throw new ForbiddenRoleError(`A human editor must ${action}`);
  }
}

async function requireProject(
  c: Context<AppEnv>,
  projectId: string,
): Promise<{ id: string; key?: string | undefined }> {
  const project = await c.get("storage").getProject(projectId);
  if (!project) {
    throw new NotFoundError("project", projectId);
  }
  return project;
}

function vectorBindings(c: Context<AppEnv>): ProjectMemoryVectorBindings | null {
  const ai = c.env.AI as Pick<Ai, "run"> | undefined;
  const index = c.env.PROJECT_MEMORY_INDEX as Pick<VectorizeIndex, "upsert" | "deleteByIds" | "query"> | undefined;
  if (!ai || !index) return null;
  return { ai, index };
}

/**
 * Best-effort Vectorize sync. D1 + FTS5 is the source of truth; in local/offline environments
 * without remote Workers AI or Vectorize bindings, D1 mutations still succeed.
 */
async function syncVectorUpsert(c: Context<AppEnv>, entry: ProjectMemoryEntry): Promise<void> {
  const bindings = vectorBindings(c);
  if (!bindings) return;
  try {
    await upsertProjectMemoryVector(bindings, entry);
  } catch (err) {
    console.warn("project memory vector upsert skipped", { entryId: entry.id, error: err });
  }
}

async function syncVectorDelete(c: Context<AppEnv>, entryId: string): Promise<void> {
  const bindings = vectorBindings(c);
  if (!bindings) return;
  try {
    await deleteProjectMemoryVector(bindings, entryId);
  } catch (err) {
    console.warn("project memory vector delete skipped", { entryId, error: err });
  }
}

async function resolveTaskCodes(
  c: Context<AppEnv>,
  projectId: string,
  projectKey: string | undefined,
  entries: readonly ProjectMemoryEntry[],
): Promise<Record<string, string>> {
  if (!projectKey) return {};
  const taskIds = new Set<string>();
  for (const entry of entries) {
    if (entry.sourceTaskId) taskIds.add(entry.sourceTaskId);
    if (entry.contradiction?.sourceTaskId) taskIds.add(entry.contradiction.sourceTaskId);
  }
  if (taskIds.size === 0) return {};

  const ids = [...taskIds];
  const codes: Record<string, string> = {};
  const chunkSize = 50;
  for (let offset = 0; offset < ids.length; offset += chunkSize) {
    const chunk = ids.slice(offset, offset + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const { results } = await c.env.DB.prepare(
      `SELECT id, number FROM tasks WHERE project_id = ? AND id IN (${placeholders}) AND number IS NOT NULL`,
    )
      .bind(projectId, ...chunk)
      .all<{ id: string; number: number }>();
    for (const row of results) {
      codes[row.id] = `${projectKey}-${String(row.number)}`;
    }
  }
  return codes;
}

function matchesFilters(entry: ProjectMemoryEntry, filters: ProjectMemoryListFilters): boolean {
  if (filters.kind !== undefined && entry.kind !== filters.kind) return false;
  if (filters.status !== undefined && entry.status !== filters.status) return false;
  if (filters.roleScope !== undefined && entry.roleScope !== filters.roleScope) return false;
  if (filters.hasContradiction === true && !entry.contradiction) return false;
  if (filters.hasContradiction === false && entry.contradiction) return false;
  const tag = filters.tag?.trim().toLowerCase();
  if (tag && !entry.tags.some((candidate) => candidate.toLowerCase() === tag)) return false;
  return true;
}

/**
 * Project memory CRUD, verification, and contradiction resolution routes (#BIT-234).
 * Intentionally omits `GET /:id/memory/:entryId` so it never shadows `GET /:id/memory/search`.
 */
export const projectMemoryCrudRouter = new Hono<AppEnv>()
  .get("/:id/memory", async (c) => {
    const projectId = c.req.param("id");
    const project = await requireProject(c, projectId);
    const kindParam = c.req.query("kind");
    const statusParam = c.req.query("status");
    const tagParam = c.req.query("tag");
    const roleScopeParam = c.req.query("roleScope");
    const hasContradictionParam = c.req.query("hasContradiction");
    const q = c.req.query("q")?.trim() ?? "";

    const parsedKind = kindParam ? ProjectMemoryKindSchema.safeParse(kindParam) : null;
    if (parsedKind && !parsedKind.success) {
      return c.json({ error: "validation_error", details: parsedKind.error.issues }, HTTP_BAD_REQUEST);
    }
    const parsedStatus = statusParam ? ProjectMemoryStatusSchema.safeParse(statusParam) : null;
    if (parsedStatus && !parsedStatus.success) {
      return c.json({ error: "validation_error", details: parsedStatus.error.issues }, HTTP_BAD_REQUEST);
    }

    const filters: ProjectMemoryListFilters = {
      ...(parsedKind?.success ? { kind: parsedKind.data } : {}),
      ...(parsedStatus?.success ? { status: parsedStatus.data } : {}),
      ...(tagParam && tagParam.trim().length > 0 ? { tag: tagParam.trim() } : {}),
      ...(roleScopeParam && roleScopeParam.trim().length > 0 ? { roleScope: roleScopeParam.trim() } : {}),
      ...(hasContradictionParam === "true"
        ? { hasContradiction: true }
        : hasContradictionParam === "false"
          ? { hasContradiction: false }
          : {}),
    };

    const store = new D1ProjectMemoryStore(c.env.DB);
    const entries =
      q.length > 0
        ? (await store.searchKeyword(projectId, q, KEYWORD_FALLBACK_LIMIT)).filter((entry) =>
            matchesFilters(entry, filters),
          )
        : await store.list(projectId, filters);
    const taskCodes = await resolveTaskCodes(c, projectId, project.key, entries);
    return c.json({ entries, taskCodes });
  })
  .post(
    "/:id/memory",
    zValidator("json", CreateProjectMemoryInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      requireEditor(c, "create project memory entries");
      const projectId = c.req.param("id");
      await requireProject(c, projectId);
      const input = c.req.valid("json");
      const store = new D1ProjectMemoryStore(c.env.DB);
      const entry = await store.create(projectId, {
        ...input,
        // Human creations are authoritative so the curator never overwrites them.
        authoritative: isAgentRequest(c) ? (input.authoritative ?? false) : true,
      });
      await syncVectorUpsert(c, entry);
      return c.json({ entry }, HTTP_CREATED);
    },
  )
  .patch(
    "/:id/memory/:entryId",
    zValidator("json", UpdateProjectMemoryInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      requireEditor(c, "edit project memory entries");
      const projectId = c.req.param("id");
      const entryId = c.req.param("entryId");
      await requireProject(c, projectId);
      const store = new D1ProjectMemoryStore(c.env.DB);
      const existing = await store.get(projectId, entryId);
      if (!existing) {
        throw new NotFoundError("project_memory", entryId);
      }
      const agent = isAgentRequest(c);
      if (agent && existing.authoritative === true) {
        throw new ForbiddenRoleError("Authoritative human-edited memory entries cannot be overwritten by agents");
      }
      const patch = c.req.valid("json");
      const entry = await store.update(projectId, entryId, {
        ...patch,
        // Any human edit marks the entry authoritative so the curator never overwrites it.
        ...(agent ? {} : { authoritative: true }),
      });
      await syncVectorUpsert(c, entry);
      return c.json({ entry });
    },
  )
  .delete("/:id/memory/:entryId", async (c) => {
    requireEditor(c, "delete project memory entries");
    const projectId = c.req.param("id");
    const entryId = c.req.param("entryId");
    await requireProject(c, projectId);
    const store = new D1ProjectMemoryStore(c.env.DB);
    const existing = await store.get(projectId, entryId);
    if (!existing) {
      throw new NotFoundError("project_memory", entryId);
    }
    if (isAgentRequest(c) && existing.authoritative === true) {
      throw new ForbiddenRoleError("Authoritative human-edited memory entries cannot be deleted by agents");
    }
    await store.delete(projectId, entryId);
    await syncVectorDelete(c, entryId);
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/:id/memory/:entryId/verify", async (c) => {
    requireEditor(c, "verify project memory entries");
    const projectId = c.req.param("id");
    const entryId = c.req.param("entryId");
    await requireProject(c, projectId);
    const store = new D1ProjectMemoryStore(c.env.DB);
    const entry = await store.markVerified(projectId, entryId);
    await syncVectorUpsert(c, entry);
    return c.json({ entry });
  })
  .post(
    "/:id/memory/:entryId/resolve-contradiction",
    zValidator("json", ResolveProjectMemoryContradictionInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      requireHumanEditor(c, "resolve project memory contradictions");
      const projectId = c.req.param("id");
      const entryId = c.req.param("entryId");
      await requireProject(c, projectId);
      const store = new D1ProjectMemoryStore(c.env.DB);
      const result = await store.resolveContradiction(projectId, entryId, c.req.valid("json"));
      await syncVectorUpsert(c, result.entry);
      if (result.superseded) {
        await syncVectorUpsert(c, result.superseded);
      }
      return c.json(result);
    },
  )
  .get("/:id/brief", async (c) => {
    const projectId = c.req.param("id");
    await requireProject(c, projectId);
    const stored = await new D1ProjectBriefStore(c.env.DB).get(projectId);
    if (!stored) {
      return c.json({ brief: null });
    }
    return c.json({
      brief: {
        body: stored.body,
        pinned: stored.pinned,
        generatedAt: new Date(stored.generatedAt).toISOString(),
        // A pinned brief is never regenerated, so it is not reported as stale.
        stale: !stored.pinned && isProjectBriefStale(stored.dirtyAt, stored.generatedAt),
      },
    });
  })
  .put(
    "/:id/brief",
    zValidator("json", ProjectBriefEditInputSchema, (result, c) => {
      if (!result.success) {
        return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
      }
      return undefined;
    }),
    async (c) => {
      requireHumanEditor(c, "edit the project brief");
      const projectId = c.req.param("id");
      await requireProject(c, projectId);
      const input = c.req.valid("json");
      await new D1ProjectBriefStore(c.env.DB).savePinned(projectId, input.body, Date.now());
      return c.json({ brief: { body: input.body, pinned: true } });
    },
  )
  .delete("/:id/brief", async (c) => {
    requireHumanEditor(c, "unpin the project brief");
    const projectId = c.req.param("id");
    await requireProject(c, projectId);
    await new D1ProjectBriefStore(c.env.DB).unpin(projectId);
    return c.body(null, HTTP_NO_CONTENT);
  });
