import {
  BUNDLE_VERSION,
  BackupBundleSchema,
  IdSchema,
  NotFoundError,
  ProjectBundleSchema,
  cloneProject,
  parseOrThrow,
  throwIfAborted,
  toTimestamp,
  type BackupBundle,
  type OperationOptions,
  type Project,
  type ProjectBundle,
} from "@bitig/core";
import { readProjectCheckpoints, writeCheckpoints } from "./checkpoints";
import { readProjectComments, writeComments } from "./comments";
import { locked, type MarkdownContext, type Signal } from "./context";
import { encodeProject, encodeTask } from "./format/codec";
import { ROOT_PATH, projectDirPath, projectFilePath, taskFilePath } from "./layout";
import { getProject, getProjects } from "./projects";
import { getTasks } from "./tasks/read";
import { writeWebhooks } from "./webhooks/files";
import { getWebhooks } from "./webhooks/operations";

export async function exportProject(
  ctx: MarkdownContext,
  id: string,
  opts?: OperationOptions,
): Promise<ProjectBundle> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "exportProject");
  const signal = opts?.signal;

  const project = await getProject(ctx, validId, opts);
  if (project === null) throw new NotFoundError("project", validId);

  const tasks = await getTasks(ctx, { projectId: validId }, opts);
  const webhooks = await getWebhooks(ctx, { projectId: validId }, opts);
  const owned = { projectId: validId, tasks };
  const comments = await ctx.lock.withLock(async () => readProjectComments(ctx, owned, signal), { signal });
  const checkpoints = await ctx.lock.withLock(async () => readProjectCheckpoints(ctx, owned, signal), { signal });

  const bundle: ProjectBundle = {
    version: BUNDLE_VERSION,
    exportedAt: toTimestamp(ctx.deps.clock()),
    project,
    tasks,
    comments,
    ...(checkpoints.length > 0 ? { checkpoints } : {}),
    ...(webhooks.length > 0 ? { webhooks } : {}),
  };
  return parseOrThrow(ProjectBundleSchema, bundle, "exportProject result");
}

/** Writes the project file, creating its directory if needed; call under the lock. */
async function writeImportedProject(ctx: MarkdownContext, project: Project, signal: Signal): Promise<void> {
  const rootEntries = await ctx.fs.listDir(ROOT_PATH, { signal });
  const dirExists = rootEntries?.some((e) => e.kind === "directory" && e.name === project.id);
  if (!dirExists) {
    await ctx.fs.makeDir(projectDirPath(project.id), { signal });
  }
  await ctx.fs.writeTextAtomic(projectFilePath(project.id), encodeProject(project), { signal });
}

export async function importProject(
  ctx: MarkdownContext,
  bundle: ProjectBundle,
  opts?: OperationOptions,
): Promise<Project> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(ProjectBundleSchema, bundle, "importProject");
  const signal = opts?.signal;

  return locked(ctx, signal, async () => {
    const projectId = validated.project.id;
    await writeImportedProject(ctx, validated.project, signal);
    for (const task of validated.tasks) {
      throwIfAborted(signal);
      await ctx.fs.writeTextAtomic(taskFilePath(projectId, task.id), encodeTask(task), { signal });
    }
    await writeComments(ctx, { projectId, comments: validated.comments ?? [] }, signal);
    await writeCheckpoints(ctx, { projectId, checkpoints: validated.checkpoints ?? [] }, signal);
    await writeWebhooks(ctx, { projectId, webhooks: validated.webhooks ?? [] }, signal);
    return cloneProject(validated.project);
  });
}

export async function exportAll(ctx: MarkdownContext, opts?: OperationOptions): Promise<BackupBundle> {
  throwIfAborted(opts?.signal);
  const projects = await getProjects(ctx, opts);
  const bundles: ProjectBundle[] = [];
  for (const project of projects) {
    throwIfAborted(opts?.signal);
    bundles.push(await exportProject(ctx, project.id, opts));
  }
  const backup: BackupBundle = {
    version: BUNDLE_VERSION,
    exportedAt: toTimestamp(ctx.deps.clock()),
    bundles,
  };
  return parseOrThrow(BackupBundleSchema, backup, "exportAll result");
}

export async function importBackup(
  ctx: MarkdownContext,
  backup: BackupBundle,
  opts?: OperationOptions,
): Promise<void> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(BackupBundleSchema, backup, "importBackup");
  for (const bundle of validated.bundles) {
    throwIfAborted(opts?.signal);
    await importProject(ctx, bundle, opts);
  }
}
