import {
  applyProjectPatch,
  applyTaskPatch,
  buildProject,
  buildTask,
  cloneComment,
  cloneProject,
  cloneTask,
  cloneWebhook,
  compareProjects,
  compareTasks,
  compareWebhooks,
  completeTaskEntity,
  renumberTask,
  withTaskAttachmentCount,
  withTaskCommentCount,
} from "../domain/entities";
import { assertTaskContainment, assertTaskDeletable, assertTaskProjectMoveAllowed } from "../domain/containment";
import { assertTaskDependencies, hasNewDependencies } from "../domain/dependencies";
import { nextTaskNumber } from "../domain/ticket-codes";
import { compareCheckpoints } from "../domain/checkpoints";
import { parseOrThrow } from "../domain/errors";
import {
  BUNDLE_VERSION,
  BackupBundleSchema,
  CheckpointSchema,
  IdSchema,
  ProjectBundleSchema,
  TaskFilterSchema,
} from "../domain/schemas";
import type {
  BackupBundle,
  CreateProjectInput,
  CreateTaskInput,
  Project,
  ProjectBundle,
  Task,
  TaskFilter,
  UpdateProjectInput,
  UpdateTaskInput,
} from "../domain/types";
import { toTimestamp } from "../runtime/ids";
import { throwIfAborted } from "../storage/abort";
import type { OperationOptions, StorageProvider } from "../storage/provider";
import { parseId, run } from "./state";
import { MemoryTaskContent } from "./task-content";

const copyProject = cloneProject;

const copyTask = cloneTask;

/**
 * Reference `StorageProvider` backed by in-process maps. State is per
 * instance and lost when the instance is discarded. Used as the contract
 * suite's baseline and as a test double for UI and MCP code.
 */
export class InMemoryStorage extends MemoryTaskContent implements StorageProvider {
  getProjects(opts?: OperationOptions): Promise<Project[]> {
    return run(opts?.signal, () => [...this.projects.values()].sort(compareProjects).map(copyProject));
  }

  getProject(id: string, opts?: OperationOptions): Promise<Project | null> {
    return run(opts?.signal, () => {
      const project = this.projects.get(parseId(id, "getProject"));
      return project === undefined ? null : copyProject(project);
    });
  }

  createProject(input: CreateProjectInput, opts?: OperationOptions): Promise<Project> {
    return run(opts?.signal, () => {
      const project = buildProject(input, this.deps, this.keys());
      this.projects.set(project.id, project);
      return copyProject(project);
    });
  }

  updateProject(id: string, patch: UpdateProjectInput, opts?: OperationOptions): Promise<Project> {
    return run(opts?.signal, () => {
      const existing = this.requireProject(parseId(id, "updateProject"));
      const next = applyProjectPatch(existing, patch, this.deps.clock(), this.keys(existing.id));
      this.projects.set(next.id, next);
      return copyProject(next);
    });
  }

  deleteProject(id: string, opts?: OperationOptions): Promise<void> {
    return run(opts?.signal, () => {
      const project = this.requireProject(parseId(id, "deleteProject"));
      const removed = new Set<string>();
      for (const task of [...this.tasks.values()]) {
        if (task.projectId === project.id) {
          this.deleteTaskAndChildren(task.id);
          removed.add(task.id);
        }
      }
      this.dropDependencies(removed);
      for (const webhook of [...this.webhooks.values()]) {
        if (webhook.projectId === project.id) this.webhooks.delete(webhook.id);
      }
      this.projects.delete(project.id);
    });
  }

  getTasks(filter?: TaskFilter, opts?: OperationOptions): Promise<Task[]> {
    return run(opts?.signal, () => {
      const { projectId } = parseOrThrow(TaskFilterSchema, filter ?? {}, "getTasks");
      return [...this.tasks.values()]
        .filter((task) => projectId === undefined || task.projectId === projectId)
        .sort(compareTasks)
        .map((task) => this.withTaskCounts(task));
    });
  }

  getTask(id: string, opts?: OperationOptions): Promise<Task | null> {
    return run(opts?.signal, () => {
      const task = this.tasks.get(parseId(id, "getTask"));
      return task === undefined ? null : this.withTaskCounts(task);
    });
  }

  saveTask(input: CreateTaskInput, opts?: OperationOptions): Promise<Task> {
    return run(opts?.signal, () => {
      const projectId = parseOrThrow(IdSchema, input.projectId, "saveTask");
      const task = buildTask({
        input: input,
        deps: this.deps,
        number: nextTaskNumber(this.tasksOf(projectId)),
        actor: opts?.actor,
        user: opts ? { userId: opts.userId, userAvatarUrl: opts.userAvatarUrl } : undefined,
      });
      this.requireProject(task.projectId);
      if (task.parentId !== undefined) assertTaskContainment(task, this.tasks.values(), "saveTask");
      if (hasNewDependencies(undefined, task)) assertTaskDependencies(task, this.tasks.values(), "saveTask");
      this.tasks.set(task.id, task);
      return copyTask(task);
    });
  }

  updateTask(id: string, patch: UpdateTaskInput, opts?: OperationOptions): Promise<Task> {
    return run(opts?.signal, () => {
      const existing = this.requireTask(parseId(id, "updateTask"));
      let next = applyTaskPatch({
        task: existing,
        patch: patch,
        now: this.deps.clock(),
        actor: opts?.actor,
        overrideBlockedBy: opts?.overrideBlockedBy,
        user: opts ? { userId: opts.userId, userAvatarUrl: opts.userAvatarUrl } : undefined,
      });
      if (next.projectId !== existing.projectId) {
        this.requireProject(next.projectId);
        assertTaskProjectMoveAllowed(existing, next.projectId, this.tasks.values(), "updateTask");
        next = renumberTask(next, nextTaskNumber(this.tasksOf(next.projectId)));
      }
      if (next.parentId !== existing.parentId || next.projectId !== existing.projectId) {
        assertTaskContainment(next, this.tasks.values(), "updateTask");
      }
      if (hasNewDependencies(existing, next)) assertTaskDependencies(next, this.tasks.values(), "updateTask");
      this.tasks.set(next.id, next);
      return this.withTaskCounts(next);
    });
  }

  deleteTask(id: string, opts?: OperationOptions): Promise<void> {
    return run(opts?.signal, () => {
      const task = this.requireTask(parseId(id, "deleteTask"));
      assertTaskDeletable(task.id, this.tasks.values(), "deleteTask");
      this.deleteTaskAndChildren(task.id);
      this.dropDependencies(new Set([task.id]));
    });
  }

  completeTask(id: string, opts?: OperationOptions): Promise<Task> {
    return run(opts?.signal, () => {
      const existing = this.requireTask(parseId(id, "completeTask"));
      const next = completeTaskEntity({
        task: existing,
        now: this.deps.clock(),
        actor: opts?.actor,
        overrideBlockedBy: opts?.overrideBlockedBy,
        user: opts ? { userId: opts.userId, userAvatarUrl: opts.userAvatarUrl } : undefined,
      });
      this.tasks.set(next.id, next);
      return this.withTaskCounts(next);
    });
  }

  exportProject(id: string, opts?: OperationOptions): Promise<ProjectBundle> {
    return run(opts?.signal, () => {
      const project = this.requireProject(parseId(id, "exportProject"));
      const tasks = [...this.tasks.values()]
        .filter((t) => t.projectId === project.id)
        .sort(compareTasks)
        .map((t) => this.withTaskCounts(t));
      const webhooks = [...this.webhooks.values()]
        .filter((w) => w.projectId === project.id)
        .sort(compareWebhooks)
        .map(cloneWebhook);
      const bundle: ProjectBundle = {
        version: BUNDLE_VERSION,
        exportedAt: toTimestamp(this.deps.clock()),
        project: copyProject(project),
        tasks,
        comments: this.commentsOf(tasks.map((t) => t.id)).map(cloneComment),
        ...([...this.checkpoints.values()].some((checkpoint) => tasks.some((task) => task.id === checkpoint.taskId))
          ? {
              checkpoints: [...this.checkpoints.values()]
                .filter((checkpoint) => tasks.some((task) => task.id === checkpoint.taskId))
                .sort(compareCheckpoints),
            }
          : {}),
        ...(webhooks.length > 0 ? { webhooks } : {}),
      };
      return parseOrThrow(ProjectBundleSchema, bundle, "exportProject result");
    });
  }

  importProject(bundle: ProjectBundle, opts?: OperationOptions): Promise<Project> {
    return run(opts?.signal, () => {
      const validated = parseOrThrow(ProjectBundleSchema, bundle, "importProject");
      this.projects.set(validated.project.id, copyProject(validated.project));
      for (const task of validated.tasks) {
        this.tasks.set(task.id, withTaskAttachmentCount(withTaskCommentCount(task, 0), 0));
      }
      for (const comment of validated.comments ?? []) {
        this.comments.set(comment.id, cloneComment(comment));
      }
      for (const checkpoint of validated.checkpoints ?? []) {
        this.checkpoints.set(
          `${checkpoint.taskId}:${String(checkpoint.stepIndex)}`,
          CheckpointSchema.parse(checkpoint),
        );
      }
      for (const webhook of validated.webhooks ?? []) {
        this.webhooks.set(webhook.id, cloneWebhook(webhook));
      }
      return copyProject(validated.project);
    });
  }

  async exportAll(opts?: OperationOptions): Promise<BackupBundle> {
    throwIfAborted(opts?.signal);
    const projects = await this.getProjects(opts);
    const bundles: ProjectBundle[] = [];
    for (const p of projects) {
      bundles.push(await this.exportProject(p.id, opts));
    }
    const backup: BackupBundle = {
      version: BUNDLE_VERSION,
      exportedAt: toTimestamp(this.deps.clock()),
      bundles,
    };
    return parseOrThrow(BackupBundleSchema, backup, "exportAll result");
  }

  async importBackup(backup: BackupBundle, opts?: OperationOptions): Promise<void> {
    throwIfAborted(opts?.signal);
    const validated = parseOrThrow(BackupBundleSchema, backup, "importBackup");
    for (const bundle of validated.bundles) {
      await this.importProject(bundle, opts);
    }
  }
}
