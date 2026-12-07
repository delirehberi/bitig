import { Hono, type Context } from "hono";
import {
  NotFoundError,
  ValidationError,
  hasMinimumOrgRole,
  resolveProjectRef,
  type ProjectMemoryEntry,
  type ProjectMemorySearchInput,
} from "@bitig/core";
import { D1ProjectMemoryStore } from "@bitig/storage-d1";
import type { AppEnv } from "../app-env";
import { ForbiddenRoleError } from "../auth";
import {
  getProjectMemoryEntry,
  resolveProjectMemoryVectorBindings,
  searchProjectMemory,
} from "../project-memory/search";

function parseMultiValueQuery(c: Context<AppEnv>, singular: string, plural: string): string[] | undefined {
  const repeated = c.req.queries(singular) ?? [];
  const csv = (c.req.queries(plural) ?? []).flatMap((raw) => raw.split(","));
  const values = [...repeated, ...csv].map((value) => value.trim()).filter((value) => value.length > 0);
  return values.length > 0 ? values : undefined;
}

function parseOptionalLimit(raw: string | undefined): number | undefined {
  if (raw === undefined || raw.trim().length === 0) return undefined;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new ValidationError("project memory search", [
      { code: "custom", path: ["limit"], message: "limit must be a positive integer", input: raw },
    ]);
  }
  return Number.parseInt(trimmed, 10);
}

async function resolveScopedProjectId(c: Context<AppEnv>): Promise<string> {
  const role = c.get("orgRole");
  if (!role || !hasMinimumOrgRole(role, "viewer")) {
    throw new ForbiddenRoleError("Forbidden: viewer role required to read project memory");
  }
  const storage = c.get("storage");
  const projectRef = c.req.param("id");
  if (!projectRef) {
    throw new NotFoundError("project", "");
  }
  const signal = c.req.raw.signal;
  const projectId = await resolveProjectRef(storage, projectRef, { signal });
  const project = await storage.getProject(projectId, { signal });
  if (!project) {
    throw new NotFoundError("project", projectRef);
  }
  return project.id;
}

function parseOptionalRoleScopes(c: Context<AppEnv>): string[] | undefined {
  const raw = c.req.query("roleScope")?.trim();
  return raw && raw.length > 0 ? [raw] : undefined;
}

export const projectMemoryRouter = new Hono<AppEnv>()
  .get("/:id/memory/search", async (c) => {
    const projectId = await resolveScopedProjectId(c);
    const query = c.req.query("q") ?? c.req.query("query") ?? "";
    const rawKind = c.req.query("kind")?.trim();
    const tags = parseMultiValueQuery(c, "tag", "tags");
    const paths = parseMultiValueQuery(c, "path", "paths");
    const limit = parseOptionalLimit(c.req.query("limit"));
    const allowedRoleScopes = parseOptionalRoleScopes(c);

    const input: ProjectMemorySearchInput = {
      query,
      ...(rawKind && rawKind.length > 0 ? { kind: rawKind as ProjectMemoryEntry["kind"] } : {}),
      ...(tags !== undefined ? { tags } : {}),
      ...(paths !== undefined ? { paths } : {}),
      ...(limit !== undefined ? { limit } : {}),
    };

    const result = await searchProjectMemory(
      {
        store: new D1ProjectMemoryStore(c.env.DB),
        vectors: resolveProjectMemoryVectorBindings(c),
      },
      projectId,
      input,
      { allowedRoleScopes },
    );
    return c.json(result);
  })
  .get("/:id/memory/:entryId", async (c) => {
    const projectId = await resolveScopedProjectId(c);
    const allowedRoleScopes = parseOptionalRoleScopes(c);
    const entry = await getProjectMemoryEntry(
      { store: new D1ProjectMemoryStore(c.env.DB) },
      projectId,
      c.req.param("entryId"),
      { allowedRoleScopes },
    );
    return c.json(entry);
  });
