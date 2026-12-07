import { ProjectMemoryKindSchema, ProjectMemoryStatusSchema, type ProjectMemoryEntry } from "@bitig/core";
import type { ProjectMemoryListFilters } from "@bitig/storage-d1";
import { z } from "zod";

export function matchesFilters(entry: ProjectMemoryEntry, filters: ProjectMemoryListFilters): boolean {
  const exact = [
    [filters.kind, entry.kind],
    [filters.status, entry.status],
    [filters.roleScope, entry.roleScope],
    [filters.hasContradiction, Boolean(entry.contradiction)],
  ];
  if (exact.some(([wanted, actual]) => wanted !== undefined && wanted !== actual)) return false;
  const tag = filters.tag?.trim().toLowerCase();
  return !tag || entry.tags.some((candidate) => candidate.toLowerCase() === tag);
}

const OptionalText = z
  .string()
  .optional()
  .transform((value) => {
    const text = value?.trim();
    return text === "" ? undefined : text;
  });

/** An empty query parameter means "no filter"; an unknown `hasContradiction` value is ignored. */
export const ListQuerySchema = z.object({
  kind: z.preprocess((value) => (value === "" ? undefined : value), ProjectMemoryKindSchema.optional()),
  status: z.preprocess((value) => (value === "" ? undefined : value), ProjectMemoryStatusSchema.optional()),
  tag: OptionalText,
  roleScope: OptionalText,
  hasContradiction: z.string().optional(),
  q: OptionalText,
});

export function listFilters(query: z.output<typeof ListQuerySchema>): ProjectMemoryListFilters {
  const { kind, status, tag, roleScope, hasContradiction } = query;
  return {
    ...(kind ? { kind } : {}),
    ...(status ? { status } : {}),
    tag,
    roleScope,
    ...(hasContradiction === "true" || hasContradiction === "false"
      ? { hasContradiction: hasContradiction === "true" }
      : {}),
  };
}
