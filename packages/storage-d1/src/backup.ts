import { eq, inArray } from "drizzle-orm";
import {
  BUNDLE_VERSION,
  BackupBundleSchema,
  IdSchema,
  NotFoundError,
  ProjectBundleSchema,
  ValidationError,
  cloneProject,
  compareCheckpoints,
  compareComments,
  parseOrThrow,
  throwIfAborted,
  toTimestamp,
  type BackupBundle,
  type OperationOptions,
  type Project,
  type ProjectBundle,
} from "@bitig/core";
import { checkpointToRecord, recordToCheckpoint } from "./checkpoints";
import { commentToRecord, recordToComment } from "./comments";
import type { D1Context } from "./context";
import { projectToRecord } from "./projects/records";
import { getProject, getProjects } from "./projects/repository";
import { checkpoints, comments, projects, tasks, webhooks } from "./schema";
import { getTasks } from "./tasks/queries";
import { taskToRecord } from "./tasks/records";
import { getWebhooks } from "./webhooks/queries";
import { webhookToRecord } from "./webhooks/records";

export async function exportProject(ctx: D1Context, id: string, opts?: OperationOptions): Promise<ProjectBundle> {
  throwIfAborted(opts?.signal);
  const validId = parseOrThrow(IdSchema, id, "exportProject");
  const project = await getProject(ctx, validId, opts);
  if (project === null) throw new NotFoundError("project", validId);

  const projectTasks = await getTasks(ctx, { projectId: validId }, opts);
  const projectWebhooks = await getWebhooks(ctx, { projectId: validId }, opts);
  const taskIds = ctx.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, validId));
  const commentRows = await ctx.db.select().from(comments).where(inArray(comments.taskId, taskIds)).all();
  const checkpointRows = await ctx.db.select().from(checkpoints).where(inArray(checkpoints.taskId, taskIds)).all();
  throwIfAborted(opts?.signal);
  const projectCheckpoints = checkpointRows.map(recordToCheckpoint).sort(compareCheckpoints);
  const bundle: ProjectBundle = {
    version: BUNDLE_VERSION,
    exportedAt: toTimestamp(ctx.deps.clock()),
    project,
    tasks: projectTasks,
    comments: commentRows.map(recordToComment).sort(compareComments),
    ...(projectCheckpoints.length > 0 ? { checkpoints: projectCheckpoints } : {}),
    ...(projectWebhooks.length > 0 ? { webhooks: projectWebhooks } : {}),
  };
  return parseOrThrow(ProjectBundleSchema, bundle, "exportProject result");
}

async function upsertImportedProject(ctx: D1Context, project: Project, opts?: OperationOptions): Promise<void> {
  const existing = await ctx.db.select().from(projects).where(eq(projects.id, project.id)).get();
  throwIfAborted(opts?.signal);
  if (existing && existing.orgId !== ctx.orgId) {
    throw new ValidationError("importProject", [
      {
        code: "custom",
        path: ["project", "id"],
        message: "Project belongs to another organisation",
        input: project.id,
      },
    ]);
  }
  const values = projectToRecord(project, ctx.orgId);
  if (existing) {
    await ctx.db.update(projects).set(values).where(eq(projects.id, project.id));
  } else {
    await ctx.db.insert(projects).values(values);
  }
  throwIfAborted(opts?.signal);
}

async function upsertImportedTasks(ctx: D1Context, bundle: ProjectBundle, opts?: OperationOptions): Promise<void> {
  for (const task of bundle.tasks) {
    throwIfAborted(opts?.signal);
    const existing = await ctx.db.select().from(tasks).where(eq(tasks.id, task.id)).get();
    throwIfAborted(opts?.signal);
    const values = taskToRecord(task);
    if (existing) {
      await ctx.db.update(tasks).set(values).where(eq(tasks.id, task.id));
    } else {
      await ctx.db.insert(tasks).values(values);
    }
  }
}

async function upsertImportedRecords(ctx: D1Context, bundle: ProjectBundle, opts?: OperationOptions): Promise<void> {
  for (const comment of bundle.comments ?? []) {
    throwIfAborted(opts?.signal);
    const values = commentToRecord(comment);
    await ctx.db.insert(comments).values(values).onConflictDoUpdate({ target: comments.id, set: values });
  }
  for (const checkpoint of bundle.checkpoints ?? []) {
    throwIfAborted(opts?.signal);
    const values = checkpointToRecord(checkpoint);
    await ctx.db.insert(checkpoints).values(values).onConflictDoUpdate({ target: checkpoints.id, set: values });
  }
  for (const webhook of bundle.webhooks ?? []) {
    throwIfAborted(opts?.signal);
    const values = webhookToRecord(webhook);
    await ctx.db.insert(webhooks).values(values).onConflictDoUpdate({ target: webhooks.id, set: values });
  }
}

export async function importProject(ctx: D1Context, bundle: ProjectBundle, opts?: OperationOptions): Promise<Project> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(ProjectBundleSchema, bundle, "importProject");
  await upsertImportedProject(ctx, validated.project, opts);
  await upsertImportedTasks(ctx, validated, opts);
  await upsertImportedRecords(ctx, validated, opts);
  return cloneProject(validated.project);
}

export async function exportAll(ctx: D1Context, opts?: OperationOptions): Promise<BackupBundle> {
  throwIfAborted(opts?.signal);
  const allProjects = await getProjects(ctx, opts);
  const bundles: ProjectBundle[] = [];
  for (const project of allProjects) {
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

export async function importBackup(ctx: D1Context, backup: BackupBundle, opts?: OperationOptions): Promise<void> {
  throwIfAborted(opts?.signal);
  const validated = parseOrThrow(BackupBundleSchema, backup, "importBackup");
  for (const bundle of validated.bundles) {
    throwIfAborted(opts?.signal);
    await importProject(ctx, bundle, opts);
  }
}
