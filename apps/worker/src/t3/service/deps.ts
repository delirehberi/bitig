import type { T3D1Store } from "@bitig/storage-d1";
import {
  type AgentRun,
  type AgentRunChild,
  type HierarchyMode,
  type RealtimeEvent,
  type StorageProvider,
  ValidationError,
} from "@bitig/core";
import type { RunProfileRouter } from "../router";
import type { ProjectKnowledgeProvider } from "../planning-context";
import type { WorkQueueContext } from "../../work-queue/dispatcher";

export interface T3ServiceDeps {
  store: T3D1Store;
  storage: StorageProvider;
  /** Org-scoped storage for writes authored by Bitig itself, bypassing request-user attribution. */
  automaticStorage?: StorageProvider | undefined;
  encryptionKey: string;
  hierarchyMode?: HierarchyMode | undefined;
  fetchFn?: typeof fetch | undefined;
  runProfileRouter?: RunProfileRouter | undefined;
  /** Optional project knowledge base provider hook (#BIT-271, #BIT-276). */
  knowledgeProvider?: ProjectKnowledgeProvider | undefined;
  /** Returns the project brief a role-bound run prompt starts with (#BIT-239). */
  projectBrief?: ((projectId: string) => Promise<string | undefined>) | undefined;
  publishRealtime?: ((event: RealtimeEvent) => Promise<void>) | undefined;
  now?: (() => number) | undefined;
  /** D1 and organisation of the work queues (#BIT-203); resolved from the Workers binding when omitted. */
  workQueue?: WorkQueueContext | undefined;
  /** Set while the dispatcher itself launches, so run changes it causes do not re-enter it. */
  dispatchingWorkQueue?: boolean | undefined;
}

export function makeValidationIssue(path: string, message: string): never {
  throw new ValidationError("t3", [
    {
      code: "custom",
      path: [path],
      message,
      input: path,
    },
  ]);
}

export function sameHostId(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b && a === b);
}

export function requireRecordedHostId(hostId: string | undefined): string {
  if (!hostId) {
    makeValidationIssue(
      "hostId",
      "This record has no originating T3 host. Ask the organisation owner to repair its host binding; Bitig will not select another host.",
    );
  }
  return hostId;
}

export function compositeThreadKey(hostId: string | null | undefined, threadId: string): string {
  return `${hostId ?? ""}\n${threadId}`;
}

export async function publishRun(deps: T3ServiceDeps, run: AgentRun | undefined): Promise<void> {
  if (run && deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run }).catch(() => undefined);
  }
}

export async function publishRunChild(deps: T3ServiceDeps, child: AgentRunChild | undefined): Promise<void> {
  if (child && deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run_child.updated", child }).catch(() => undefined);
  }
}

/** Epoch milliseconds from the injected clock, or the real one. */
export function currentTime(deps: Pick<T3ServiceDeps, "now">): number {
  return deps.now ? deps.now() : Date.now();
}
