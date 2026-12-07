import {
  PROJECT_MEMORY_ANCHORS_MAX,
  PROJECT_MEMORY_TAGS_MAX,
  isRecordedMemory,
  unionBounded,
  type CreateProjectMemoryInput,
  type CurationCandidate,
  type CurationDecision,
  type ProjectMemoryContradiction,
  type ProjectMemoryEntry,
} from "@bitig/core";
import type { CurationItemKey, CurationRecord, D1MemoryCurationStore, D1ProjectMemoryStore } from "@bitig/storage-d1";
import type { DecideCuration } from "./curation-model";
import { searchProjectMemory } from "./search";
import { upsertProjectMemoryVector, type ProjectMemoryVectorBindings } from "./vector-index";

const SIMILAR_ENTRIES_LIMIT = 5;
const PROTECTED_ENTRY_REASON = "This entry was edited by a person; the curator proposes this change instead of applying it.";

export interface CurationDeps {
  readonly memory: D1ProjectMemoryStore;
  readonly curation: D1MemoryCurationStore;
  readonly vectors?: ProjectMemoryVectorBindings | undefined;
  readonly decide: DecideCuration;
}

export interface CurationSource {
  readonly taskId: string;
  readonly roleId: string;
  readonly commit: string | null;
}

interface CurationItem {
  readonly key: CurationItemKey;
  readonly candidate: CurationCandidate;
  readonly source: CurationSource;
}

type TargetedDecision = Exclude<CurationDecision, { action: "create" }>;

function toEntryInput({ candidate, source }: CurationItem): CreateProjectMemoryInput {
  return {
    ...candidate,
    sourceTaskId: source.taskId,
    sourceRoleId: source.roleId,
    sourceCommit: source.commit,
  };
}

function toContradiction(item: CurationItem, target: ProjectMemoryEntry, reason: string): ProjectMemoryContradiction {
  const { candidate, source } = item;
  return {
    proposedTitle: candidate.title,
    proposedBody: candidate.body,
    // Resolving a proposal replaces tags and anchors, so it carries the entry's own ones too.
    proposedTags: unionBounded(target.tags, candidate.tags, PROJECT_MEMORY_TAGS_MAX),
    proposedAnchors: unionBounded(target.anchors, candidate.anchors, PROJECT_MEMORY_ANCHORS_MAX),
    reason,
    sourceTaskId: source.taskId,
    sourceRoleId: source.roleId,
    sourceCommit: source.commit,
    flaggedAt: new Date().toISOString(),
  };
}

async function applyToTarget(
  deps: CurationDeps,
  item: CurationItem,
  target: ProjectMemoryEntry,
  decision: TargetedDecision,
): Promise<CurationRecord> {
  const { curation } = deps;
  // An entry already waiting on a person is left alone until they resolve it.
  if (decision.action === "skip" || target.contradiction) return curation.skip(item.key, target.id);
  if (decision.action === "contradiction") {
    return curation.flag(item.key, target, toContradiction(item, target, decision.reason));
  }
  if (target.authoritative) {
    return curation.flag(item.key, target, toContradiction(item, target, PROTECTED_ENTRY_REASON));
  }
  const tags = unionBounded(target.tags, item.candidate.tags, PROJECT_MEMORY_TAGS_MAX);
  const anchors = unionBounded(target.anchors, item.candidate.anchors, PROJECT_MEMORY_ANCHORS_MAX);
  if (decision.action === "merge") {
    return curation.merge(item.key, target, { title: decision.title, body: decision.body, tags, anchors });
  }
  return curation.supersede(item.key, target, { ...toEntryInput(item), roleScope: target.roleScope, tags, anchors });
}

async function applyCandidate(deps: CurationDeps, item: CurationItem): Promise<CurationRecord> {
  const { entries } = await searchProjectMemory(
    { store: deps.memory, vectors: deps.vectors },
    item.key.projectId,
    { query: item.candidate.title, limit: SIMILAR_ENTRIES_LIMIT },
  );
  if (entries.length === 0) return deps.curation.create(item.key, toEntryInput(item));
  // An exact repeat needs no model.
  const repeat = entries.find((entry) => isRecordedMemory(entry, item.candidate));
  if (repeat) return deps.curation.skip(item.key, repeat.id);
  const decision = await deps.decide(item.candidate, entries);
  if (decision.action === "create") return deps.curation.create(item.key, toEntryInput(item));
  const target = entries.find((entry) => entry.id === decision.targetId);
  if (!target) throw new Error(`curator model chose an entry it was not shown: ${decision.targetId}`);
  return applyToTarget(deps, item, target, decision);
}

/** Re-embeds what the record changed. Also runs on redelivery, which repairs a failed upsert. */
async function syncVectors(deps: CurationDeps, projectId: string, record: CurationRecord): Promise<void> {
  const { vectors } = deps;
  if (!vectors || record.outcome === "skipped" || record.outcome === "flagged") return;
  const ids = [record.entryId, ...(record.supersededId ? [record.supersededId] : [])];
  for (const entry of await deps.memory.getMany(projectId, ids)) {
    await upsertProjectMemoryVector(vectors, entry);
  }
}

/** Curates one candidate exactly once, however often the queue delivers it (#BIT-237). */
export async function curateCandidate(deps: CurationDeps, item: CurationItem): Promise<CurationRecord> {
  const record = (await deps.curation.find(item.key)) ?? (await applyCandidate(deps, item));
  await syncVectors(deps, item.key.projectId, record);
  return record;
}
