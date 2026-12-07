import type { StorageProvider } from "@bitig/core";
import { applyUserOpts, assertMinRole, type StorageGuardOptions } from "./guard-options";

type ProjectGuards = Pick<
  StorageProvider,
  "getProjects" | "getProject" | "createProject" | "updateProject" | "deleteProject"
>;

export function projectGuards(storage: StorageProvider, guard: StorageGuardOptions): ProjectGuards {
  const { orgRole } = guard;
  return {
    getProjects: (opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getProjects(opts);
    },
    getProject: (id, opts) => {
      assertMinRole(orgRole, "viewer");
      return storage.getProject(id, opts);
    },
    createProject: (input, opts) => {
      assertMinRole(orgRole, "owner");
      return storage.createProject(input, applyUserOpts(opts, guard));
    },
    updateProject: (id, patch, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.updateProject(id, patch, applyUserOpts(opts, guard));
    },
    deleteProject: async (id, opts) => {
      assertMinRole(orgRole, "owner");
      await guard.beforeDeleteProject?.(id);
      return storage.deleteProject(id, applyUserOpts(opts, guard));
    },
  };
}

type TransferGuards = Pick<
  StorageProvider,
  "exportProject" | "importProject" | "exportAll" | "importBackup"
>;

export function transferGuards(storage: StorageProvider, guard: StorageGuardOptions): TransferGuards {
  const { orgRole } = guard;
  return {
    exportProject: (id, opts) => {
      assertMinRole(orgRole, "editor");
      return storage.exportProject(id, opts);
    },
    importProject: (bundle, opts) => {
      assertMinRole(orgRole, "owner");
      return storage.importProject(bundle, applyUserOpts(opts, guard));
    },
    exportAll: (opts) => {
      assertMinRole(orgRole, "editor");
      return storage.exportAll(opts);
    },
    importBackup: (backup, opts) => {
      assertMinRole(orgRole, "owner");
      return storage.importBackup(backup, applyUserOpts(opts, guard));
    },
  };
}
