import { and, eq, ne } from "drizzle-orm";
import {
  IdSchema,
  NotFoundError,
  applyProjectPatch,
  buildProject,
  cloneProject,
  compareProjects,
  parseOrThrow,
  throwIfAborted,
  type CreateProjectInput,
  type OperationOptions,
  type Project,
  type UpdateProjectInput,
} from "@bitig/core";
import type { D1Context } from "../context";
import { projects, type ProjectRecord } from "../schema";
import { projectToRecord, projectUpdateColumns, recordToProject } from "./records";

function inOrg(ctx: D1Context, projectId: string) {
  return and(eq(projects.id, projectId), eq(projects.orgId, ctx.orgId));
}

export function findProjectRow(ctx: D1Context, projectId: string): Promise<ProjectRecord | undefined> {
  return ctx.db.select().from(projects).where(inOrg(ctx, projectId)).get();
}

/** Keys of every project in this organisation except `exceptId`. */
async function projectKeys(ctx: D1Context, exceptId?: string): Promise<string[]> {
  const condition =
    exceptId === undefined
      ? eq(projects.orgId, ctx.orgId)
      : and(eq(projects.orgId, ctx.orgId), ne(projects.id, exceptId));
  const rows = await ctx.db.select({ key: projects.key }).from(projects).where(condition).all();
  return rows.flatMap((row) => (row.key === null ? [] : [row.key]));
}

export async function getProjects(ctx: D1Context, opts?: OperationOptions): Promise<Project[]> {
  throwIfAborted(opts?.signal);
  const rows = await ctx.db.select().from(projects).where(eq(projects.orgId, ctx.orgId)).all();
  throwIfAborted(opts?.signal);
  const result = rows.map(recordToProject);
  result.sort(compareProjects);
  return result.map(cloneProject);
}

export async function getProject(ctx: D1Context, id: string, opts?: OperationOptions): Promise<Project | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getProject");
  const row = await findProjectRow(ctx, validId);
  throwIfAborted(opts?.signal);
  if (!row) return null;
  return cloneProject(recordToProject(row));
}

export async function createProject(
  ctx: D1Context,
  input: CreateProjectInput,
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  const project = buildProject(input, ctx.deps, await projectKeys(ctx));
  throwIfAborted(opts?.signal);
  await ctx.db.insert(projects).values(projectToRecord(project, ctx.orgId));
  throwIfAborted(opts?.signal);
  return cloneProject(project);
}

export async function updateProject(
  ctx: D1Context,
  { id, patch }: { id: string; patch: UpdateProjectInput },
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateProject");
  const existingRow = await findProjectRow(ctx, validId);
  throwIfAborted(opts?.signal);
  if (!existingRow) throw new NotFoundError("project", validId);

  const existing = recordToProject(existingRow);
  const next = applyProjectPatch(existing, patch, ctx.deps.clock(), await projectKeys(ctx, validId));
  throwIfAborted(opts?.signal);
  await ctx.db.update(projects).set(projectUpdateColumns(next)).where(inOrg(ctx, validId));
  throwIfAborted(opts?.signal);
  return cloneProject(next);
}
