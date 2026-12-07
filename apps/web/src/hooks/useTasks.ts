import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import {
  checkNewTaskStatus,
  checkStatusChange,
  withTaskAttachmentCount,
  withTaskCommentCount,
  type CreateTaskInput,
  type OperationOptions,
  type RealtimeEvent,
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

interface StatusChangeOptionsInput {
  readonly storage: StorageProvider;
  readonly id: string;
  readonly status: Task["status"] | undefined;
  readonly context: string;
  readonly choice?: StatusChangeChoice | undefined;
  readonly actor: string;
  readonly dependsOn?: readonly string[] | null | undefined;
}

/**
 * Checked here as well as on the server, so every storage implementation refuses a blocked
 * change too. The refusal carries the blockers (`blockedByFromError`) for the confirmation.
 */
async function statusChangeOptions(input: StatusChangeOptionsInput): Promise<OperationOptions | undefined> {
  const { storage, id, status, context, choice, actor, dependsOn } = input;
  if (status === undefined) return actor === "you" ? undefined : { actor };
  const overrideBlockedBy = await checkStatusChange({
    storage,
    id,
    status,
    context,
    opts: { overrideBlocked: choice?.overrideBlocked === true, dependsOn },
  });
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

interface SeenEntityIds {
  readonly createdComments: Set<string>;
  readonly deletedComments: Set<string>;
  readonly createdAttachments: Set<string>;
  readonly deletedAttachments: Set<string>;
}

function recordOnce(seen: Set<string>, id: string): boolean {
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
}

function incrementTaskCounter(
  setTasks: Dispatch<SetStateAction<Task[]>>,
  targetTaskId: string,
  apply: (task: Task) => Task,
): void {
  setTasks((prev) => prev.map((task) => (task.id === targetTaskId ? apply(task) : task)));
}

function decrementOrResync(options: {
  readonly seen: Set<string>;
  readonly itemId: string;
  readonly targetTaskId: string | undefined;
  readonly setTasks: Dispatch<SetStateAction<Task[]>>;
  readonly resyncTasks: () => Promise<void>;
  readonly decrement: (task: Task) => Task;
}): void {
  const { seen, itemId, targetTaskId, setTasks, resyncTasks, decrement } = options;
  if (!recordOnce(seen, itemId)) return;
  if (targetTaskId !== undefined) {
    incrementTaskCounter(setTasks, targetTaskId, decrement);
    return;
  }
  void resyncTasks();
}

function handleTaskCounterEvent(
  event: RealtimeEvent,
  seen: SeenEntityIds,
  setTasks: Dispatch<SetStateAction<Task[]>>,
  resyncTasks: () => Promise<void>,
): void {
  if (event.type === "comment.created" && recordOnce(seen.createdComments, event.comment.id)) {
    incrementTaskCounter(setTasks, event.comment.taskId, (t) => withTaskCommentCount(t, (t.commentCount ?? 0) + 1));
  } else if (event.type === "comment.deleted") {
    decrementOrResync({
      seen: seen.deletedComments,
      itemId: event.id,
      targetTaskId: event.taskId,
      setTasks,
      resyncTasks,
      decrement: (t) => withTaskCommentCount(t, Math.max(0, (t.commentCount ?? 0) - 1)),
    });
  } else if (event.type === "attachment.created" && recordOnce(seen.createdAttachments, event.attachment.id)) {
    incrementTaskCounter(setTasks, event.attachment.taskId, (t) =>
      withTaskAttachmentCount(t, (t.attachmentCount ?? 0) + 1),
    );
  } else if (event.type === "attachment.deleted") {
    decrementOrResync({
      seen: seen.deletedAttachments,
      itemId: event.id,
      targetTaskId: event.taskId,
      setTasks,
      resyncTasks,
      decrement: (t) => withTaskAttachmentCount(t, Math.max(0, (t.attachmentCount ?? 0) - 1)),
    });
  }
}

function useTasksRealtime(
  projectId: string | undefined,
  setTasks: Dispatch<SetStateAction<Task[]>>,
  resyncTasks: () => Promise<void>,
) {
  const seenRef = useRef<SeenEntityIds>({
    createdComments: new Set<string>(),
    deletedComments: new Set<string>(),
    createdAttachments: new Set<string>(),
    deletedAttachments: new Set<string>(),
  });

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
      case "sync":
        void resyncTasks();
        break;
      default:
        handleTaskCounterEvent(event, seenRef.current, setTasks, resyncTasks);
        break;
    }
  });
}

function useTasksLoad(storage: StorageProvider, projectId?: string) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const filter = projectId ? { projectId } : undefined;
    storage
      .getTasks(filter, { signal: controller.signal })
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

  const refreshTasks = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      setTasks(await storage.getTasks(projectId ? { projectId } : undefined));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load tasks");
    } finally {
      setIsLoading(false);
    }
  }, [storage, projectId]);

  useTasksRealtime(projectId, setTasks, resyncTasks);
  return { tasks, setTasks, isLoading, error, resyncTasks, refreshTasks };
}

function useTaskStatusMutations(
  storage: StorageProvider,
  projectId: string | undefined,
  actorName: string,
  setTasks: Dispatch<SetStateAction<Task[]>>,
) {
  const updateTask = useCallback(
    async (id: string, patch: UpdateTaskInput, choice?: StatusChangeChoice): Promise<Task> => {
      const opts = await statusChangeOptions({
        storage,
        id,
        status: patch.status,
        context: "updateTask",
        choice,
        actor: actorName,
        dependsOn: patch.dependsOn,
      });
      const updated = await storage.updateTask(id, patch, opts);
      setTasks((prev) => upsertTask(prev, updated, projectId));
      return updated;
    },
    [storage, projectId, actorName, setTasks],
  );

  const completeTask = useCallback(
    async (id: string, choice?: StatusChangeChoice): Promise<Task> => {
      const opts = await statusChangeOptions({
        storage,
        id,
        status: "done",
        context: "completeTask",
        choice,
        actor: actorName,
      });
      const completed = await storage.completeTask(id, { ...opts, actor: actorName });
      setTasks((prev) => upsertTask(prev, completed, projectId));
      return completed;
    },
    [storage, projectId, actorName, setTasks],
  );

  const deleteTask = useCallback(
    async (id: string): Promise<void> => {
      await storage.deleteTask(id, { actor: actorName });
      setTasks((prev) => prev.filter((t) => t.id !== id));
    },
    [storage, actorName, setTasks],
  );

  return { updateTask, completeTask, deleteTask };
}

export function useTasks(storage: StorageProvider, projectId?: string) {
  const auth = useOptionalAuth();
  const actorName = auth?.profile?.displayName ?? "you";
  const { tasks, setTasks, isLoading, error, resyncTasks, refreshTasks } = useTasksLoad(storage, projectId);
  const { updateTask, completeTask, deleteTask } = useTaskStatusMutations(storage, projectId, actorName, setTasks);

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
    [storage, projectId, actorName, tasks.length, setTasks],
  );

  return { tasks, isLoading, error, saveTask, updateTask, completeTask, deleteTask, refreshTasks, resyncTasks };
}
