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
import { locked, type MarkdownContext, type Signal } from "./context";
import { decodeProject, encodeProject } from "./format/codec";
import { projectDirPath, projectFilePath } from "./layout";
import { listProjectIds } from "./scan";
import { dropDependencies, readProjectTasks } from "./tasks/read";

function projectKeys(projects: readonly Project[]): string[] {
  return projects.flatMap((p) => (p.key === undefined ? [] : [p.key]));
}

/** Every project, unsorted; call under the lock. */
async function readProjects(ctx: MarkdownContext, signal: Signal): Promise<Project[]> {
  const projects: Project[] = [];
  for (const projectId of await listProjectIds(ctx, signal)) {
    throwIfAborted(signal);
    const filePath = projectFilePath(projectId);
    const text = await ctx.fs.readText(filePath, { signal });
    if (text !== null) projects.push(decodeProject(projectId, text, filePath));
  }
  return projects;
}

export async function getProjects(ctx: MarkdownContext, opts?: OperationOptions): Promise<Project[]> {
  throwIfAborted(opts?.signal);
  return locked(ctx, opts?.signal, async () => {
    const projects = await readProjects(ctx, opts?.signal);
    projects.sort(compareProjects);
    return projects.map(cloneProject);
  });
}

export async function getProject(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<Project | null> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "getProject");
  return locked(ctx, opts?.signal, async () => {
    const filePath = projectFilePath(validId);
    const text = await ctx.fs.readText(filePath, { signal: opts?.signal });
    if (text === null) return null;
    return cloneProject(decodeProject(validId, text, filePath));
  });
}

export async function createProject(
  ctx: MarkdownContext,
  input: CreateProjectInput,
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  return locked(ctx, opts?.signal, async () => {
    const projects = await readProjects(ctx, opts?.signal);
    const project = buildProject(input, ctx.deps, projectKeys(projects));
    await ctx.fs.makeDir(projectDirPath(project.id), { signal: opts?.signal });
    const filePath = projectFilePath(project.id);
    await ctx.fs.writeTextAtomic(filePath, encodeProject(project), { signal: opts?.signal });
    return cloneProject(project);
  });
}

export async function updateProject(
  ctx: MarkdownContext,
  { id, patch }: { id: string; patch: UpdateProjectInput },
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "updateProject");
  return locked(ctx, opts?.signal, async () => {
    const filePath = projectFilePath(validId);
    const text = await ctx.fs.readText(filePath, { signal: opts?.signal });
    if (text === null) throw new NotFoundError("project", validId);

    const existing = decodeProject(validId, text, filePath);
    const others = (await readProjects(ctx, opts?.signal)).filter((p) => p.id !== validId);
    const next = applyProjectPatch(existing, patch, ctx.deps.clock(), projectKeys(others));
    await ctx.fs.writeTextAtomic(filePath, encodeProject(next), { signal: opts?.signal });
    return cloneProject(next);
  });
}

export async function deleteProject(ctx: MarkdownContext, id: string, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "deleteProject");
  return locked(ctx, opts?.signal, async () => {
    const exists = await ctx.fs.fileExists(projectFilePath(validId), { signal: opts?.signal });
    if (!exists) throw new NotFoundError("project", validId);

    const removed = new Set((await readProjectTasks(ctx, validId, opts?.signal)).map((task) => task.id));
    await ctx.fs.removeDir(projectDirPath(validId), { signal: opts?.signal });
    if (removed.size > 0) await dropDependencies(ctx, removed, opts?.signal);
  });
}
