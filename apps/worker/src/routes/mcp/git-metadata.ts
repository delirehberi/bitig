import { NotFoundError, type AgentRun, type ReportT3GitMetadataInput } from "@bitig/core";
import { D1ProjectMemoryStore } from "@bitig/storage-d1";
import { flagProjectMemoryForChangedPaths } from "../../project-memory/changed-paths";
import { resolveProjectMemoryVectorBindings } from "../../project-memory/search";
import { reportTaskT3GitMetadata } from "../../t3/service";
import type { McpRequest } from "./context";

/** A reported change to an anchored file marks the memory entries that describe it (#BIT-240). */
export async function reportAndFlagGitMetadata(
  { c, t3Deps }: McpRequest,
  input: ReportT3GitMetadataInput,
  signal: AbortSignal,
): Promise<AgentRun> {
  const run = await reportTaskT3GitMetadata(t3Deps, input, signal);
  const { changedPaths } = input.metadata;
  if (!changedPaths) return run;
  const task = await c.get("storage").getTask(run.taskId, { signal });
  if (!task) throw new NotFoundError("task", run.taskId);
  await flagProjectMemoryForChangedPaths(
    { store: new D1ProjectMemoryStore(c.env.DB), vectors: resolveProjectMemoryVectorBindings(c) },
    task.projectId,
    changedPaths,
  );
  return run;
}
