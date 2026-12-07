import { useCallback, useEffect, useRef, useState } from "react";
import {
  checkNewTaskStatus,
  checkStatusChange,
  withTaskAttachmentCount,
  withTaskCommentCount,
  type CreateTaskInput,
  type OperationOptions,
  type StorageProvider,
  type Task,
  type UpdateTaskInput,
} from "@bitig/core";
import { useOptionalAuth } from "../auth/useAuth";
import { trackEvent } from "../services/analytics";
import { useRealtimeEvent } from "./useRealtime";

/** A person's confirmed go-ahead to start or complete a task despite unfinished dependencies. */
export interface StatusChangeChoice {
  readonly overrideBlocked?: boolean;
}

/**
 * Checked here as well as on the server, so every storage implementation refuses a blocked
 * change too. The refusal carries the blockers (`blockedByFromError`) for the confirmation.
 */
async function statusChangeOptions(
  storage: StorageProvider,
  id: string,
  status: Task["status"] | undefined,
  context: string,
  choice: StatusChangeChoice | undefined,
  actor: string,
  dependsOn?: readonly string[] | null,
): Promise<OperationOptions | undefined> {
  if (status === undefined) return actor === "you" ? undefined : { actor };
  const overrideBlockedBy = await checkStatusChange({ storage: storage, id: id, status: status, context: context, opts: {
    overrideBlocked: choice?.overrideBlocked === true,
    dependsOn,
  } });
  return { actor, ...(overrideBlockedBy.length > 0 ? { overrideBlockedBy } : {}) };
}

function upsertTask(tasks: readonly Task[], incoming: Task, projectId?: string): Task[] {
  if (projectId !== undefined && incoming.projectId !== projectId) {
    return tasks.filter((t) => t.id !== incoming.id);
  }
  if (tasks.some((t) => t.id === incoming.id)) {
    return tasks.map((t) => {
      if (t.id !== incoming.id) return t;
      const commentCount = incoming.commentCount ?? t.commentCount;
      const attachmentCount = incoming.attachmentCount ?? t.attachmentCount;
      return {
        ...incoming,
        ...(commentCount !== undefined ? { commentCount } : {}),
        ...(attachmentCount !== undefined ? { attachmentCount } : {}),
      };
    });
  }
  return [...tasks, incoming];
}

export function useTasks(storage: StorageProvider, projectId?: string) {
  const auth = useOptionalAuth();
  const actorName = auth?.profile?.displayName ?? "you";
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const createdCommentIdsRef = useRef(new Set<string>());
  const deletedCommentIdsRef = useRef(new Set<string>());
  const createdAttachmentIdsRef = useRef(new Set<string>());
  const deletedAttachmentIdsRef = useRef(new Set<string>());

  useEffect(() => {
    const controller = new AbortController();
    const filter = projectId ? { projectId } : undefined;
    const opts: OperationOptions = { signal: controller.signal };
    storage
      .getTasks(filter, opts)
      .then((result) => {
        setTasks(result);
        setIsLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Failed to load tasks");
        setIsLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [storage, projectId]);

  /** Re-reads the list without a loading state; a failure keeps what is shown. */
  const resyncTasks = useCallback(async () => {
    try {
      setTasks(await storage.getTasks(projectId ? { projectId } : undefined));
    } catch (err: unknown) {
      console.warn("failed to resync tasks", err);
    }
  }, [storage, projectId]);

  useRealtimeEvent((event) => {
    switch (event.type) {
      case "task.created":
      case "task.updated":
        setTasks((prev) => upsertTask(prev, event.task, projectId));
        break;
      case "task.deleted":
        setTasks((prev) => prev.filter((t) => t.id !== event.id));
        break;
      case "project.deleted":
        setTasks((prev) => prev.filter((t) => t.projectId !== event.id));
        break;
      case "comment.created": {
        if (createdCommentIdsRef.current.has(event.comment.id)) break;
        createdCommentIdsRef.current.add(event.comment.id);
        setTasks((prev) =>
          prev.map((t) =>
            t.id === event.comment.taskId
              ? withTaskCommentCount(t, (t.commentCount ?? 0) + 1)
              : t,
          ),
        );
        break;
      }
      case "comment.deleted": {
        if (deletedCommentIdsRef.current.has(event.id)) break;
        deletedCommentIdsRef.current.add(event.id);
        if (event.taskId !== undefined) {
          const targetTaskId = event.taskId;
          setTasks((prev) =>
            prev.map((t) =>
              t.id === targetTaskId
                ? withTaskCommentCount(t, Math.max(0, (t.commentCount ?? 0) - 1))
                : t,
            ),
          );
        } else {
          const filter = projectId ? { projectId } : undefined;
          void storage
            .getTasks(filter)
            .then((result) => {
              setTasks(result);
            })
            .catch((err: unknown) => {
              console.warn("failed to resync tasks", err);
            });
        }
        break;
      }
      case "attachment.created": {
        if (createdAttachmentIdsRef.current.has(event.attachment.id)) break;
        createdAttachmentIdsRef.current.add(event.attachment.id);
        setTasks((prev) =>
          prev.map((t) =>
            t.id === event.attachment.taskId
              ? withTaskAttachmentCount(t, (t.attachmentCount ?? 0) + 1)
              : t,
          ),
        );
        break;
      }
      case "attachment.deleted": {
        if (deletedAttachmentIdsRef.current.has(event.id)) break;
        deletedAttachmentIdsRef.current.add(event.id);
        if (event.taskId !== undefined) {
          const targetTaskId = event.taskId;
          setTasks((prev) =>
            prev.map((t) =>
              t.id === targetTaskId
                ? withTaskAttachmentCount(t, Math.max(0, (t.attachmentCount ?? 0) - 1))
                : t,
            ),
          );
        } else {
          const filter = projectId ? { projectId } : undefined;
          void storage
            .getTasks(filter)
            .then((result) => {
              setTasks(result);
            })
            .catch((err: unknown) => {
              console.warn("failed to resync tasks", err);
            });
        }
        break;
      }
      case "sync": {
        void resyncTasks();
        break;
      }
      default:
        break;
    }
  });

  const refreshTasks = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const filter = projectId ? { projectId } : undefined;
      const result = await storage.getTasks(filter);
      setTasks(result);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load tasks");
    } finally {
      setIsLoading(false);
    }
  }, [storage, projectId]);

  const saveTask = useCallback(
    async (input: CreateTaskInput): Promise<Task> => {
      await checkNewTaskStatus(storage, input, "saveTask");
      // Only the loaded scope is known here: project-scoped when projectId is set, so this is not user-wide.
      const isFirstTask = tasks.length === 0;
      const created = await storage.saveTask(input, { actor: actorName });
      trackEvent("task_created", { is_first_task: isFirstTask });
      setTasks((prev) => upsertTask(prev, created, projectId));
      return created;
    },
    [storage, projectId, actorName, tasks],
  );

  const updateTask = useCallback(
    async (id: string, patch: UpdateTaskInput, choice?: StatusChangeChoice): Promise<Task> => {
      const opts = await statusChangeOptions(
        storage,
        id,
        patch.status,
        "updateTask",
        choice,
        actorName,
        patch.dependsOn,
      );
      const updated = await storage.updateTask(id, patch, opts);
      setTasks((prev) => upsertTask(prev, updated, projectId));
      return updated;
    },
    [storage, projectId, actorName],
  );

  const completeTask = useCallback(
    async (id: string, choice?: StatusChangeChoice): Promise<Task> => {
      const opts = await statusChangeOptions(storage, id, "done", "completeTask", choice, actorName);
      const completed = await storage.completeTask(id, { ...opts, actor: actorName });
      setTasks((prev) => upsertTask(prev, completed, projectId));
      return completed;
    },
    [storage, projectId, actorName],
  );

  const deleteTask = useCallback(
    async (id: string): Promise<void> => {
      await storage.deleteTask(id, { actor: actorName });
      setTasks((prev) => prev.filter((t) => t.id !== id));
    },
    [storage, actorName],
  );

  return {
    tasks,
    isLoading,
    error,
    saveTask,
    updateTask,
    completeTask,
    deleteTask,
    refreshTasks,
    resyncTasks,
  };
}
