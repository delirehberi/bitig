import {
  ValidationError,
  defaultIdGenerator,
  type OperationOptions,
  type WorkQueueItem,
} from "@bitig/core";
import type { WorkQueueActor, WorkQueueServiceDeps } from "./types";

export function clock(deps: WorkQueueServiceDeps): number {
  return deps.t3.now ? deps.t3.now() : Date.now();
}

export function newId(deps: WorkQueueServiceDeps): string {
  return (deps.idGenerator ?? defaultIdGenerator)();
}

export function actorOptions(actor: WorkQueueActor): OperationOptions {
  return {
    actor: actor.name,
    userId: actor.id,
    ...(actor.avatarUrl !== undefined ? { userAvatarUrl: actor.avatarUrl } : {}),
  };
}

export function itemCode(item: WorkQueueItem): string {
  return `${item.key.toUpperCase()}-${String(item.number)}`;
}

export function normalizeCode(code: string): string {
  return code.trim().replace(/^#/, "").toUpperCase();
}

export function customIssue(context: string, path: string, message: string): ValidationError {
  return new ValidationError(context, [{ code: "custom", path: [path], message }]);
}
