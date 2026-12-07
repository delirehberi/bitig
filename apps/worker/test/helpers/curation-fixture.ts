import { env } from "cloudflare:workers";
import { createExecutionContext, createMessageBatch, getQueueResult } from "cloudflare:test";
import { vi } from "vitest";
import type { CurationDecision, CurationJob, HandoffPacket, ProjectMemoryEntry } from "@bitig/core";
import { D1MemoryCurationStore, D1ProjectMemoryStore } from "@bitig/storage-d1";
import type { CurationDeps } from "../../src/project-memory/curate";
import type { DecideCuration } from "../../src/project-memory/curation-model";
import { handleCurationBatch } from "../../src/project-memory/curation-queue";
import { PROJECT_MEMORY_EMBEDDING_DIMENSIONS } from "../../src/project-memory/vector-index";
import { submitTaskHandoff } from "../../src/task-handoffs";
import { HANDOFF_PACKET, handoffFixture } from "./handoff-fixture";

export const LEARNING = {
  kind: "command",
  title: "Run the tests with make",
  body: "Use make test; it loads the pinned Node version.",
  anchors: ["Makefile"],
};

/** In-memory Vectorize: every vector of a namespace is a match. */
function fakeVectors() {
  const upsert = vi.fn((vectors: VectorizeVector[]) => {
    for (const vector of vectors) stored.set(vector.id, vector);
    return Promise.resolve({ mutationId: "test" });
  });
  const stored = new Map<string, VectorizeVector>();
  const index = {
    upsert,
    deleteByIds: () => Promise.resolve({ mutationId: "test" }),
    query: (_values: unknown, options?: VectorizeQueryOptions) => {
      const matches = [...stored.values()]
        .filter((vector) => vector.namespace === options?.namespace)
        .map((vector) => ({ id: vector.id, score: 1 }));
      return Promise.resolve({ matches, count: matches.length });
    },
  };
  const ai = {
    run: () => Promise.resolve({ data: [new Array<number>(PROJECT_MEMORY_EMBEDDING_DIMENSIONS).fill(0)] }),
  };
  return { bindings: { ai, index } as unknown as NonNullable<CurationDeps["vectors"]>, stored, upsert };
}

export async function curationFixture() {
  const handoffs = await handoffFixture();
  const memory = new D1ProjectMemoryStore(env.DB);
  const curation = new D1MemoryCurationStore(env.DB);
  const vectors = fakeVectors();
  const decide = vi.fn<DecideCuration>(() => Promise.reject(new Error("The model was not expected to run")));
  const deps: CurationDeps = { memory, curation, vectors: vectors.bindings, decide };
  const jobs: CurationJob[] = [];
  const curationQueue = {
    send: (job: CurationJob) => {
      jobs.push(job);
      return Promise.resolve({ metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } } });
    },
  };

  const handoff = async (learnings: HandoffPacket["learnings"]): Promise<CurationJob> => {
    await submitTaskHandoff(
      handoffs.deps,
      { taskId: handoffs.task.id, packet: { ...HANDOFF_PACKET, learnings } },
      { signal: new AbortController().signal, curationQueue },
    );
    const job = jobs.at(-1);
    if (!job) throw new Error("The handoff queued no curation job");
    return job;
  };
  /** Delivers one message to the consumer and reports whether it was acked or retried. */
  const deliver = async (body: unknown) => {
    const batch = createMessageBatch("bitig-memory-curation", [
      { id: "message", timestamp: new Date(), attempts: 1, body },
    ]);
    const context = createExecutionContext();
    await handleCurationBatch(batch, env, deps);
    return getQueueResult(batch, context);
  };
  const curate = async (learning: typeof LEARNING) => deliver(await handoff([learning]));
  const entries = (): Promise<ProjectMemoryEntry[]> => memory.list(handoffs.task.projectId);
  const onlyEntry = async (): Promise<ProjectMemoryEntry> => {
    const [entry, ...others] = await entries();
    if (!entry || others.length > 0)
      throw new Error(`Expected one entry, found ${String(others.length + (entry ? 1 : 0))}`);
    return entry;
  };
  const answer = (decision: (target: ProjectMemoryEntry) => CurationDecision): void => {
    decide.mockImplementation((_candidate, similar) => {
      const [target] = similar;
      if (!target) throw new Error("The model was asked without similar entries");
      return Promise.resolve(decision(target));
    });
  };

  return { ...handoffs, memory, curation, vectors, decide, jobs, handoff, deliver, curate, entries, onlyEntry, answer };
}
