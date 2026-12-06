import {
  type AgentRun,
  type AgentRunChild,
  NotFoundError,
  type ReportChildMergeInput,
  ReportChildMergeInputSchema,
  type ReportT3GitMetadataInput,
  ReportT3GitMetadataInputSchema,
  resolveTaskRef,
  type T3GitMetadata,
  type T3RunUsageReadout,
} from "@bitig/core";
import { recordRunSummary } from "../run-milestones";
import { dispatchWorkQueuesForT3 } from "../../work-queue/dispatcher";
import { makeValidationIssue, publishRunChild, type T3ServiceDeps } from "./deps";
import { labelTask } from "./umbrella-parent";

async function syncAgentRunChildGitMetadata(
  deps: Pick<T3ServiceDeps, "store" | "publishRealtime">,
  run: AgentRun,
  now: number,
): Promise<void> {
  if (!run.parentTaskId) return;
  if (run.branch === undefined && run.headSha === undefined) return;
  const updatedChild = await deps.store
    .updateAgentRunChild(run.parentTaskId, run.taskId, {
      ...(run.branch !== undefined ? { branch: run.branch } : {}),
      ...(run.headSha !== undefined ? { headSha: run.headSha } : {}),
      now,
    })
    .catch(() => undefined);
  if (updatedChild && deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run_child.updated", child: updatedChild }).catch(() => undefined);
  }
}

/** Records agent-reported Git data after organisation and run identity validation. */
export async function reportTaskT3GitMetadata(
  deps: T3ServiceDeps,
  input: ReportT3GitMetadataInput,
  signal?: AbortSignal,
): Promise<AgentRun> {
  const parsed = ReportT3GitMetadataInputSchema.parse(input);
  if (!parsed.runId && !parsed.threadId) {
    makeValidationIssue(
      "runId",
      "Pass at least one of runId (from your launch instructions) or threadId to identify the task run; metadata was not recorded.",
    );
  }
  signal?.throwIfAborted();
  // The scoped storage enforces organisation ownership before the unscoped run-table update.
  const operationOptions = signal ? { signal } : {};
  const taskId = await resolveTaskRef(deps.storage, parsed.taskId, operationOptions);
  if (!await deps.storage.getTask(taskId, operationOptions)) throw new NotFoundError("task", taskId);
  signal?.throwIfAborted();
  const now = deps.now?.() ?? Date.now();
  const run = await deps.store.updateAgentRunGitMetadata(taskId, parsed.runId, parsed.threadId, parsed.metadata, now);
  if (!run) {
    const existingRun = await deps.store.getAgentRunByTaskId(taskId);
    if (!existingRun) {
      makeValidationIssue(
        "taskId",
        "This task has no recorded T3 run; metadata was not recorded.",
      );
    }
    if (parsed.runId && parsed.runId === existingRun.id && parsed.threadId && parsed.threadId !== existingRun.threadId) {
      makeValidationIssue(
        "threadId",
        `threadId "${parsed.threadId}" does not match this task's T3 thread (runId "${parsed.runId}" matched). Omit threadId when passing runId, or pass the T3 threadId instead of a provider-local thread/session ID; metadata was not recorded.`,
      );
    }
    if (parsed.runId && parsed.runId !== existingRun.id) {
      makeValidationIssue(
        "runId",
        `runId "${parsed.runId}" does not match the current run for this task (the run may have been replaced by a newer session); metadata was not recorded.`,
      );
    }
    makeValidationIssue(
      "threadId",
      `threadId "${parsed.threadId ?? ""}" does not match the current T3 thread for this task; metadata was not recorded.`,
    );
  }
  await syncAgentRunChildGitMetadata(deps, run, now);
  await recordRunSummary(deps, run);
  if (deps.publishRealtime) {
    await deps.publishRealtime({ type: "agent_run.updated", run }).catch((err: unknown) => {
      console.warn("Could not publish T3 Git metadata update", err);
    });
  }
  return run;
}

/**
 * Records that an umbrella session merged a finished child task's branch into the integration
 * branch (`merged_at` / `merged_sha` in `agent_run_children`, #BIT-190).
 */
export async function reportChildMerge(
  deps: T3ServiceDeps,
  input: ReportChildMergeInput,
  signal?: AbortSignal,
): Promise<AgentRunChild> {
  const parsed = ReportChildMergeInputSchema.parse(input);
  signal?.throwIfAborted();
  const operationOptions = signal ? { signal } : {};
  const [parentTaskId, childTaskId] = await Promise.all([
    resolveTaskRef(deps.storage, parsed.parentTaskId, operationOptions),
    resolveTaskRef(deps.storage, parsed.childTaskId, operationOptions),
  ]);
  const [parentTask, childTask] = await Promise.all([
    deps.storage.getTask(parentTaskId, operationOptions),
    deps.storage.getTask(childTaskId, operationOptions),
  ]);
  if (!parentTask) throw new NotFoundError("task", parentTaskId);
  if (!childTask) throw new NotFoundError("task", childTaskId);
  signal?.throwIfAborted();
  const now = deps.now?.() ?? Date.now();
  const updated = await deps.store.recordAgentRunChildMerge(parentTaskId, childTaskId, {
    mergedSha: parsed.mergedSha,
    mergedAt: now,
  });
  if (!updated) {
    const [parentLabel, childLabel] = await Promise.all([
      labelTask(deps.storage, parentTask),
      labelTask(deps.storage, childTask),
    ]);
    makeValidationIssue(
      "childTaskId",
      `Task ${childLabel} has no recorded child T3 run under umbrella task ${parentLabel}.`,
    );
  }
  await publishRunChild(deps, updated);
  await dispatchWorkQueuesForT3(deps);
  return updated;
}

export async function persistLiveGitMetadata(deps: T3ServiceDeps, run: AgentRun, metadata: T3GitMetadata | undefined, now: number): Promise<AgentRun> {
  if (!metadata || !Object.entries(metadata).some(([key, value]) =>
    JSON.stringify(run[key as keyof T3GitMetadata] ?? null) !== JSON.stringify(value),
  )) return run;
  const updated = (await deps.store.updateAgentRunGitMetadata(run.taskId, run.id, run.threadId, metadata, now)) ?? run;
  await syncAgentRunChildGitMetadata(deps, updated, now);
  return updated;
}

/**
 * Stores the timing and provider usage of a completed run (#BIT-163). Writes only when a value differs
 * from the stored one, so the realtime and database churn stays bounded on repeated live reads.
 */
export async function persistLiveRunUsage(
  deps: T3ServiceDeps,
  run: AgentRun,
  readout: T3RunUsageReadout | undefined,
  now: number,
): Promise<AgentRun> {
  if (!readout) return run;
  const changed = (Object.keys(readout) as (keyof T3RunUsageReadout)[]).some(
    (key) => readout[key] !== run[key],
  );
  if (!changed) return run;
  const updated = (await deps.store.updateAgentRunUsage(run, readout, now)) ?? run;
  await recordRunSummary(deps, updated);
  return updated;
}
