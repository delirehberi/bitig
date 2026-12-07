import {
  CurationJobSchema,
  buildCurationCandidates,
  type CurationJob,
  type TaskHandoff,
} from "@bitig/core";
import {
  D1MemoryCurationStore,
  D1ProjectMemoryStore,
  D1Storage,
  D1TaskHandoffStore,
} from "@bitig/storage-d1";
import { createCurationDecider } from "./curation-model";
import { curateCandidate, type CurationDeps } from "./curate";

const CURATION_RETRY_DELAY_SECONDS = 60;

export type CurationQueue = Pick<Queue<CurationJob>, "send">;

/**
 * Queues a stored handoff for curation when it has anything to curate. The handoff is already
 * saved, so a queue outage is logged rather than failing the agent's `handoff_task` call.
 */
export async function enqueueCuration(
  queue: CurationQueue,
  handoff: TaskHandoff,
  context: { readonly orgId: string; readonly sourceCommit: string | null },
): Promise<void> {
  if (buildCurationCandidates(handoff.packet, handoff.sourceRoleId).length === 0) return;
  try {
    await queue.send({ type: "curate", taskId: handoff.taskId, handoffId: handoff.id, ...context });
  } catch (error) {
    console.error("project memory curation could not be queued", { handoffId: handoff.id, error });
  }
}

/** Curates every candidate of the job's handoff. A deleted task or handoff leaves nothing to do. */
export async function runCurationJob(env: Env, deps: CurationDeps, job: CurationJob): Promise<void> {
  const task = await new D1Storage({ db: env.DB, orgId: job.orgId }).getTask(job.taskId);
  if (!task) return;
  const history = await new D1TaskHandoffStore(env.DB, job.orgId).list(job.taskId);
  const handoff = history.find((candidate) => candidate.id === job.handoffId);
  if (!handoff) return;
  const source = { taskId: task.id, roleId: handoff.sourceRoleId, commit: job.sourceCommit };
  const candidates = buildCurationCandidates(handoff.packet, handoff.sourceRoleId);
  for (const [itemIndex, candidate] of candidates.entries()) {
    const key = { handoffId: handoff.id, itemIndex, projectId: task.projectId };
    await curateCandidate(deps, { key, candidate, source });
  }
}

function curationDeps(env: Env): CurationDeps {
  return {
    memory: new D1ProjectMemoryStore(env.DB),
    curation: new D1MemoryCurationStore(env.DB),
    vectors: { ai: env.AI, index: env.PROJECT_MEMORY_INDEX },
    decide: createCurationDecider(env.AI),
  };
}

/**
 * Queue consumer. Messages run one at a time (the queue also has `max_concurrency: 1`) so two
 * handoffs with the same learning cannot both create it.
 */
export async function handleCurationBatch(
  batch: MessageBatch,
  env: Env,
  deps: CurationDeps = curationDeps(env),
): Promise<void> {
  for (const message of batch.messages) {
    const job = CurationJobSchema.safeParse(message.body);
    if (!job.success) {
      console.error("discarding an invalid curation job", { messageId: message.id, issues: job.error.issues });
      message.ack();
      continue;
    }
    try {
      await runCurationJob(env, deps, job.data);
      message.ack();
    } catch (error) {
      console.error("project memory curation failed", { handoffId: job.data.handoffId, error });
      message.retry({ delaySeconds: CURATION_RETRY_DELAY_SECONDS });
    }
  }
}
