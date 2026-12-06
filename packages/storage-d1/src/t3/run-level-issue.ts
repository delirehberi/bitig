import { ValidationError } from "@bitig/core";

/** Throws a validation error for one run level field. */
export function throwRunLevelIssue(
  entity: "runLevel" | "runLevelMap",
  path: "key" | "levels" | "replacementKey",
  message: string,
  input?: string,
): never {
  throw new ValidationError(entity, [
    { code: "custom", path: [path], message, ...(input !== undefined ? { input } : {}) },
  ]);
}
