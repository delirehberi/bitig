import { throwIfAborted, type OperationOptions, type RuntimeDeps } from "@bitig/core";
import type { FileSystemPort } from "./fs/port";
import type { LockPort } from "./lock/port";

export interface MarkdownContext {
  readonly fs: FileSystemPort;
  readonly lock: LockPort;
  readonly deps: RuntimeDeps;
}

export type Signal = OperationOptions["signal"];

/** Runs `run` under the storage lock, giving up if the operation was aborted while waiting for it. */
export function locked<T>(ctx: MarkdownContext, signal: Signal, run: () => Promise<T>): Promise<T> {
  return ctx.lock.withLock(
    async () => {
      throwIfAborted(signal);
      return run();
    },
    { signal },
  );
}

export function userIdentity(opts?: OperationOptions) {
  return opts ? { userId: opts.userId, userAvatarUrl: opts.userAvatarUrl } : undefined;
}
