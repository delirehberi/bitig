import type { StorageProvider } from "@bitig/core";
import { applyUserOpts, assertMinRole, type StorageGuardOptions } from "./guard-options";

type TaskGuards = Pick<
  StorageProvider,
  "getTasks" | "getTask" | "saveTask" | "updateTask" | "deleteTask" | "completeTask"
>;

export function taskGuards(storage: StorageProvider, guard: StorageGuardOptions): TaskGuards {
  const { orgRole } = guard;
  return {
    getTasks: (filter, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getTasks(filter, opts);
    },
    getTask: (id, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getTask(id, opts);
    },
    saveTask: (input, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.saveTask(input, applyUserOpts(opts, guard));
    },
    updateTask: (id, patch, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.updateTask(id, patch, applyUserOpts(opts, guard));
    },
    deleteTask: (id, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.deleteTask(id, applyUserOpts(opts, guard));
    },
    completeTask: (id, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.completeTask(id, applyUserOpts(opts, guard));
    },
  };
}

type CheckpointGuards = Pick<
  StorageProvider,
  "getCheckpoints" | "saveCheckpoint"
>;

export function checkpointGuards(storage: StorageProvider, guard: StorageGuardOptions): CheckpointGuards {
  const { orgRole } = guard;
  return {
    getCheckpoints: (taskId, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getCheckpoints(taskId, opts);
    },
    saveCheckpoint: (input, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.saveCheckpoint(input, applyUserOpts(opts, guard));
    },
  };
}
