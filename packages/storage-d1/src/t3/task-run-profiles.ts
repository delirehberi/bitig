import { eq, inArray } from "drizzle-orm";
import { type TaskRunProfileRecord, taskRunProfiles, tasks } from "../schema";
import type { T3StoreScope } from "./scope";
import { nonEmptyTrimmed, omitNullish, orNull } from "./values";
import {
  canOverwriteRunProfile,
  NotFoundError,
  parseOrThrow,
  type RunProfileSource,
  RunProfileTouchesSchema,
  type T3ModelSelection,
  type T3ModelSelectionOption,
  T3ModelSelectionSchema,
  type TaskRunProfile,
  TaskRunProfileSchema,
  toTimestamp,
} from "@bitig/core";

export interface StoredTaskRunProfile extends TaskRunProfile {
  readonly taskId: string;
  readonly updatedBy?: string | undefined;
  readonly updatedAt: string;
}

export interface SaveTaskRunProfileInput {
  taskId: string;
  level?: string | null | undefined;
  effort?: string | null | undefined;
  selection?: T3ModelSelection | null | undefined;
  touches?: readonly string[] | null | undefined;
  parallelSafe?: boolean | null | undefined;
  source?: RunProfileSource | undefined;
  reason?: string | null | undefined;
  confidence?: number | null | undefined;
  updatedBy?: string | null | undefined;
  now?: number | undefined;
}

const EFFORT_OPTION_IDS: ReadonlySet<string> = new Set(["effort", "reasoningEffort", "thinkingEffort"]);
const PROFILE_FIELDS = [
  "level",
  "effort",
  "selection",
  "touches",
  "parallelSafe",
  "reason",
  "confidence",
] as const satisfies readonly (keyof TaskRunProfile & keyof SaveTaskRunProfileInput)[];

function selectionFromRow({ providerInstanceId, model, options }: TaskRunProfileRecord): T3ModelSelection | undefined {
  if (!providerInstanceId || !model) return undefined;
  const parsed = T3ModelSelectionSchema.safeParse({
    providerInstanceId,
    model,
    ...(options && options.length > 0 ? { options } : {}),
  });
  return parsed.data;
}

/** A profile without a full model selection stores its effort as a lone option. */
function effortFromOptions(options: TaskRunProfileRecord["options"]): string | undefined {
  for (const { id, value } of options ?? []) {
    const effort = EFFORT_OPTION_IDS.has(id) && typeof value === "string" ? value.trim() : "";
    if (effort) return effort;
  }
  return undefined;
}

function touchesFromRow(row: TaskRunProfileRecord): string[] | undefined {
  const touches = RunProfileTouchesSchema.safeParse(row.touches ?? []).data ?? [];
  return touches.length > 0 ? touches : undefined;
}

/** The profile after a save: absent fields keep their stored value and `null` clears them. */
function mergeProfile(
  input: SaveTaskRunProfileInput,
  existing: StoredTaskRunProfile | undefined,
  source: RunProfileSource,
): TaskRunProfile {
  const fields = PROFILE_FIELDS.map((key) => [key, input[key] === undefined ? existing?.[key] : input[key]]);
  return parseOrThrow(
    TaskRunProfileSchema,
    { ...omitNullish(Object.fromEntries(fields) as Record<string, unknown>), source },
    "saveTaskRunProfile",
  );
}

function profileOptions({ selection, effort }: TaskRunProfile): T3ModelSelectionOption[] | null {
  if (selection?.options && selection.options.length > 0) return [...selection.options];
  return effort === undefined ? null : [{ id: "effort", value: effort }];
}

function profileColumns(profile: TaskRunProfile): Omit<TaskRunProfileRecord, "taskId" | "updatedBy" | "updatedAt"> {
  return {
    levelKey: orNull(profile.level),
    providerInstanceId: orNull(profile.selection?.providerInstanceId),
    model: orNull(profile.selection?.model),
    options: profileOptions(profile),
    touches: profile.touches ? [...profile.touches] : null,
    parallelSafe: orNull(profile.parallelSafe),
    source: profile.source,
    reason: orNull(profile.reason),
    confidence: orNull(profile.confidence),
  };
}

export function toStoredTaskRunProfile(row: TaskRunProfileRecord): StoredTaskRunProfile {
  const selection = selectionFromRow(row);
  const profile = TaskRunProfileSchema.parse({
    ...omitNullish({
      level: row.levelKey,
      effort: selection ? undefined : effortFromOptions(row.options),
      selection,
      touches: touchesFromRow(row),
      parallelSafe: row.parallelSafe,
      reason: row.reason,
      confidence: row.confidence,
    }),
    source: row.source,
  });

  return {
    ...profile,
    taskId: row.taskId,
    ...(row.updatedBy !== null ? { updatedBy: row.updatedBy } : {}),
    updatedAt: toTimestamp(new Date(row.updatedAt)),
  };
}

/** Run profiles of tasks (#BIT-185). */
export class TaskRunProfileStore {
  constructor(
    private readonly scope: T3StoreScope,
  ) {}

  async getTaskRunProfile(taskId: string): Promise<StoredTaskRunProfile | undefined> {
    if (!(await this.scope.canAccessTask(taskId))) return undefined;
    const rows = await this.scope.db
      .select()
      .from(taskRunProfiles)
      .where(eq(taskRunProfiles.taskId, taskId))
      .limit(1);
    const row = rows[0];
    return row ? toStoredTaskRunProfile(row) : undefined;
  }

  async listTaskRunProfiles(projectId?: string): Promise<StoredTaskRunProfile[]> {
    if (projectId !== undefined) {
      if (!(await this.scope.canAccessProject(projectId))) return [];
      const projectTaskIds = this.scope.db
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.projectId, projectId));
      const rows = await this.scope.db
        .select()
        .from(taskRunProfiles)
        .where(inArray(taskRunProfiles.taskId, projectTaskIds));
      return rows.map(toStoredTaskRunProfile);
    }
    if (!this.scope.explicitOrgScope) {
      const rows = await this.scope.db.select().from(taskRunProfiles);
      return rows.map(toStoredTaskRunProfile);
    }
    const rows = await this.scope.db
      .select()
      .from(taskRunProfiles)
      .where(inArray(taskRunProfiles.taskId, this.scope.orgTaskIds()));
    return rows.map(toStoredTaskRunProfile);
  }

  /**
   * Creates or updates a task's run profile (#BIT-185).
   * Enforces `canOverwriteRunProfile` so a `manual` profile is never overwritten by `agent` or `router`,
   * and an `agent` profile is never overwritten by `router`. When an incoming write is rejected by
   * source precedence, returns the existing stored profile unchanged.
   */
  async saveTaskRunProfile(input: SaveTaskRunProfileInput): Promise<StoredTaskRunProfile> {
    const { taskId } = input;
    if (!(await this.scope.canAccessTask(taskId))) {
      throw new NotFoundError("task", taskId);
    }
    const existing = await this.getTaskRunProfile(taskId);
    const source: RunProfileSource = input.source ?? "agent";
    if (existing && !canOverwriteRunProfile(existing, source)) {
      return existing;
    }

    const columns = {
      ...profileColumns(mergeProfile(input, existing, source)),
      updatedBy: input.updatedBy === undefined ? orNull(existing?.updatedBy) : nonEmptyTrimmed(input.updatedBy),
      updatedAt: input.now ?? Date.now(),
    };
    const record: TaskRunProfileRecord = { taskId, ...columns };
    await this.scope.db
      .insert(taskRunProfiles)
      .values(record)
      .onConflictDoUpdate({ target: taskRunProfiles.taskId, set: columns });
    return toStoredTaskRunProfile(record);
  }

  async deleteTaskRunProfile(taskId: string): Promise<boolean> {
    if (!(await this.scope.canAccessTask(taskId))) return false;
    const deleted = await this.scope.db
      .delete(taskRunProfiles)
      .where(eq(taskRunProfiles.taskId, taskId))
      .returning({ taskId: taskRunProfiles.taskId });
    return deleted.length > 0;
  }
}
