import { ValidationError } from "@bitig/core";
import { resolveTaskRunProfileWithSelection, suggestTaskRunProfile } from "../../t3/service";
import { requireRole, type McpRequest, type ToolHooks } from "./context";

type RunProfileHooks = Pick<
  ToolHooks,
  "getTaskRunProfileWithSelection" | "saveTaskRunProfile" | "suggestTaskRunProfile"
>;
type SaveProfileInput = Parameters<NonNullable<ToolHooks["saveTaskRunProfile"]>>[0];

async function assertRunLevelExists(t3Deps: McpRequest["t3Deps"], level: string | null | undefined) {
  if (level === undefined || level === null) return;
  const levels = await t3Deps.store.listRunLevels();
  if (levels.some((l) => l.key === level)) return;
  throw new ValidationError("taskRunProfile", [
    {
      code: "custom",
      path: ["runProfile", "level"],
      message: `Run level "${level}" does not exist in this organisation.`,
      input: level,
    },
  ]);
}

async function saveRunProfile({ c, t3Deps }: McpRequest, input: SaveProfileInput) {
  await assertRunLevelExists(t3Deps, input.level);
  const { taskId, level, effort, selection, touches, parallelSafe, reason } = input;
  const optional = Object.fromEntries(
    Object.entries({ level, effort, selection, touches, parallelSafe, reason }).filter(
      ([, value]) => value !== undefined,
    ),
  ) as Pick<SaveProfileInput, "level" | "effort" | "selection" | "touches" | "parallelSafe" | "reason">;
  const saved = await t3Deps.store.saveTaskRunProfile({
    taskId,
    ...optional,
    source: input.source,
    updatedBy: c.get("user")?.id ?? input.actor,
  });
  await t3Deps.publishRealtime?.({ type: "task_run_profile.updated", taskId });
  return saved;
}

export function runProfileHooks(request: McpRequest): RunProfileHooks {
  const { c, t3Deps } = request;
  return {
    getTaskRunProfileWithSelection: async (taskId) => {
      try {
        const { profile, resolved, nextLevelUp } = await resolveTaskRunProfileWithSelection(t3Deps, taskId);
        return {
          profile: profile ?? null,
          resolved,
          ...(nextLevelUp ? { nextLevelUp } : {}),
        };
      } catch {
        return {
          profile: null,
          resolved: { source: "default" as const, skipped: [] },
        };
      }
    },
    saveTaskRunProfile: (input) => saveRunProfile(request, input),
    suggestTaskRunProfile: async (input) => {
      requireRole(c, "editor", "to suggest a run profile");
      return await suggestTaskRunProfile(t3Deps, input.taskId, {
        actor: c.get("user")?.id ?? input.actor,
        cache: caches.default,
        signal: input.signal,
      });
    },
  };
}
