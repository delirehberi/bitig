import { z } from "zod";
import {
  PROJECT_MEMORY_ANCHORS_MAX,
  PROJECT_MEMORY_ANCHOR_MAX,
  PROJECT_MEMORY_BODY_MAX,
  PROJECT_MEMORY_CONTRADICTION_REASON_MAX,
  PROJECT_MEMORY_TAG_MAX,
  PROJECT_MEMORY_TITLE_MAX,
  ProjectMemoryKindSchema,
  type ProjectMemoryEntry,
  type ProjectMemoryKind,
} from "./project-memory";
import { ROLE_TEMPLATE_SEEDS } from "./role-template-seeds";
import type { HandoffPacket } from "./task-handoff";

const CODE_REVIEWER_ROLE_SLUG = "code-reviewer";
/** Handoff learnings carry a free-text kind; one outside the memory kinds is stored as this. */
const FALLBACK_KIND: ProjectMemoryKind = "gotcha";

/**
 * The queue message (#BIT-237). It points at the stored handoff instead of copying its learnings,
 * because a packet can be far larger than the 128 KB Cloudflare Queues allows per message.
 */
export const CurationJobSchema = z.strictObject({
  type: z.literal("curate"),
  orgId: z.string().min(1),
  taskId: z.string().min(1),
  handoffId: z.string().min(1),
  sourceCommit: z.string().min(1).nullable(),
});

export type CurationJob = z.output<typeof CurationJobSchema>;

const TargetIdSchema = z.string().min(1);

/** What the curator model may answer for one candidate and its similar entries. */
export const CurationDecisionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create") }),
  z.object({ action: z.literal("skip"), targetId: TargetIdSchema }),
  z.object({
    action: z.literal("merge"),
    targetId: TargetIdSchema,
    title: z.string().trim().min(1).max(PROJECT_MEMORY_TITLE_MAX),
    body: z.string().trim().min(1).max(PROJECT_MEMORY_BODY_MAX),
  }),
  z.object({ action: z.literal("supersede"), targetId: TargetIdSchema }),
  z.object({
    action: z.literal("contradiction"),
    targetId: TargetIdSchema,
    reason: z.string().trim().min(1).max(PROJECT_MEMORY_CONTRADICTION_REASON_MAX),
  }),
]);

export type CurationDecision = z.output<typeof CurationDecisionSchema>;

export interface CurationCandidate {
  readonly kind: ProjectMemoryKind;
  readonly title: string;
  readonly body: string;
  readonly tags: string[];
  readonly anchors: string[];
}

/** Appends new values without duplicates, keeping the existing ones first, up to `max`. */
export function unionBounded(existing: readonly string[], added: readonly string[], max: number): string[] {
  return [...new Set([...existing, ...added])].slice(0, max);
}

function toAnchors(paths: readonly string[]): string[] {
  const usable = paths.filter((path) => path.length <= PROJECT_MEMORY_ANCHOR_MAX);
  return unionBounded([], usable, PROJECT_MEMORY_ANCHORS_MAX);
}

function toTitle(text: string): string {
  const [firstLine = ""] = text.split("\n");
  return firstLine.slice(0, PROJECT_MEMORY_TITLE_MAX).trim();
}

function fromLearning(learning: HandoffPacket["learnings"][number]): CurationCandidate {
  const kind = ProjectMemoryKindSchema.safeParse(learning.kind.toLowerCase());
  return {
    kind: kind.success ? kind.data : FALLBACK_KIND,
    title: toTitle(learning.title),
    body: learning.body,
    tags: kind.success ? [] : [learning.kind.slice(0, PROJECT_MEMORY_TAG_MAX).trim()],
    anchors: toAnchors(learning.anchors),
  };
}

/** A code reviewer sending work back to another role, as opposed to passing it. */
function isReviewBounce(packet: HandoffPacket, sourceRoleId: string): boolean {
  const reviewer = ROLE_TEMPLATE_SEEDS.find((seed) => seed.slug === CODE_REVIEWER_ROLE_SLUG);
  return reviewer?.id === sourceRoleId && packet.status !== "done" && packet.suggested_next_role !== null;
}

/**
 * Memory candidates of one handoff: its learnings, plus a gotcha when it is a review bounce.
 * The order is stable, so a candidate's index identifies it across queue redeliveries.
 */
export function buildCurationCandidates(packet: HandoffPacket, sourceRoleId: string): CurationCandidate[] {
  const candidates = packet.learnings.map(fromLearning);
  if (!isReviewBounce(packet, sourceRoleId)) return candidates;
  const body = `${packet.summary}\n\n${packet.context_for_next}`.slice(0, PROJECT_MEMORY_BODY_MAX).trim();
  return [
    ...candidates,
    {
      kind: "gotcha",
      title: toTitle(packet.summary),
      body,
      tags: ["review-bounce"],
      anchors: toAnchors(packet.artifacts.files),
    },
  ];
}

function normalize(text: string): string {
  return text.trim().replaceAll(/\s+/g, " ").toLowerCase();
}

function sameText(left: { title: string; body: string }, right: { title: string; body: string }): boolean {
  return normalize(left.title) === normalize(right.title) && normalize(left.body) === normalize(right.body);
}

/** True when the entry, or its pending proposal, already says exactly what the candidate says. */
export function isRecordedMemory(entry: ProjectMemoryEntry, candidate: CurationCandidate): boolean {
  if (sameText(entry, candidate)) return true;
  const pending = entry.contradiction;
  if (!pending) return false;
  return sameText({ title: pending.proposedTitle, body: pending.proposedBody }, candidate);
}
