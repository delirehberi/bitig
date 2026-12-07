import type { StorageProvider } from "@bitig/core";
import { commentGuards } from "./comment-guards";
import { attachmentGuards, webhookGuards } from "./content-guards";
import type { StorageGuardOptions } from "./guard-options";
import { projectGuards, transferGuards } from "./project-guards";
import { checkpointGuards, taskGuards } from "./task-guards";

/** Wraps the request storage with role checks and server-side attribution. */
export function withUserAndRoleGuard(
  storage: StorageProvider,
  guard: StorageGuardOptions,
): StorageProvider {
  return {
    ...projectGuards(storage, guard),
    ...taskGuards(storage, guard),
    ...checkpointGuards(storage, guard),
    ...commentGuards(storage, guard),
    ...attachmentGuards(storage, guard),
    ...webhookGuards(storage, guard),
    ...transferGuards(storage, guard),
  };
}
