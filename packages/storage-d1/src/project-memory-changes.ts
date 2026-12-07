import {
  ValidationError,
  type CreateProjectMemoryInput,
  type ProjectMemoryContradiction,
  type ProjectMemoryEntry,
  type ResolveProjectMemoryContradictionInput,
  type UpdateProjectMemoryInput,
} from "@bitig/core";

type ColumnValue = string | number | null;

export function invalidMemory(context: string, message: string, path: string): ValidationError {
  return new ValidationError(context, [{ code: "custom", message, path: [path] }]);
}

function mapNullable<T>(value: T | null | undefined, map: (present: T) => ColumnValue): ColumnValue | undefined {
  if (value === undefined) return undefined;
  return value === null ? null : map(value);
}

/** The columns an edit writes; anchors live in their own table and are handled separately. */
export function patchColumns(patch: UpdateProjectMemoryInput): (readonly [string, ColumnValue])[] {
  const columns: readonly (readonly [string, ColumnValue | undefined])[] = [
    ["kind", patch.kind],
    ["title", patch.title],
    ["body", patch.body],
    ["tags", mapNullable(patch.tags, (tags) => JSON.stringify(tags))],
    ["role_scope", patch.roleScope],
    ["status", patch.status],
    ["source_commit", patch.sourceCommit],
    ["verified_at", mapNullable(patch.verifiedAt, (at) => Date.parse(at))],
    ["authoritative", mapNullable(patch.authoritative, Number)],
    ["contradiction", mapNullable(patch.contradiction, (flagged) => JSON.stringify(flagged))],
  ];
  return columns.flatMap(([column, value]) => (value === undefined ? [] : [[column, value] as const]));
}

type ContradictionResolution =
  | { readonly type: "update"; readonly patch: UpdateProjectMemoryInput }
  | { readonly type: "supersede"; readonly replacement: CreateProjectMemoryInput };

interface FlaggedEntry {
  readonly current: ProjectMemoryEntry;
  readonly flagged: ProjectMemoryContradiction;
}

type ResolveInput = ResolveProjectMemoryContradictionInput;

/** The content a resolution takes from the curator's proposal, with the person's edits on top. */
function proposedContent(input: ResolveInput, flagged: ProjectMemoryContradiction) {
  return {
    title: input.title ?? flagged.proposedTitle,
    body: input.body ?? flagged.proposedBody,
    tags: input.tags ?? flagged.proposedTags,
    anchors: input.anchors ?? flagged.proposedAnchors,
  };
}

function replacementFor(input: ResolveInput, { current, flagged }: FlaggedEntry): CreateProjectMemoryInput {
  return {
    ...proposedContent(input, flagged),
    kind: current.kind,
    roleScope: current.roleScope,
    sourceTaskId: flagged.sourceTaskId ?? current.sourceTaskId,
    sourceRoleId: flagged.sourceRoleId ?? current.sourceRoleId,
    sourceCommit: flagged.sourceCommit ?? current.sourceCommit,
    authoritative: true,
  };
}

/**
 * What a person's decision writes. Human resolutions always mark the resulting entry authoritative
 * and verified so the curator will never overwrite the decision.
 */
export function planContradictionResolution(
  input: ResolveInput,
  entry: FlaggedEntry,
  verifiedAt: string,
): ContradictionResolution {
  if (input.action === "supersede_with_proposed") {
    return { type: "supersede", replacement: replacementFor(input, entry) };
  }
  const resolved = { status: "active", verifiedAt, authoritative: true, contradiction: null } as const;
  const { action, ...edits } = input;
  if (action === "keep_existing") return { type: "update", patch: { ...edits, ...resolved } };
  const { sourceCommit } = entry.flagged;
  return {
    type: "update",
    patch: {
      ...proposedContent(input, entry.flagged),
      ...(sourceCommit !== null ? { sourceCommit } : {}),
      ...resolved,
    },
  };
}
