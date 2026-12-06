import { eq } from "drizzle-orm";
import { projectRunSettings, type ProjectRunSettingsRecord } from "../schema";
import type { RunLevelSeedStore } from "./run-level-seed";
import type { T3StoreScope } from "./scope";
import { firstDefined, omitUndefined, orNull } from "./values";
import {
  DEFAULT_MAX_PARALLEL_CHILDREN,
  NotFoundError,
  parseOrThrow,
  type ProjectRunSettings,
  ProjectRunSettingsSchema,
  RunProfileTouchesSchema,
  toTimestamp,
  type UpsertProjectRunSettingsInput,
  UpsertProjectRunSettingsInputSchema,
  ValidationError,
} from "@bitig/core";

export function toProjectRunSettings(row: ProjectRunSettingsRecord): ProjectRunSettings {
  const serialPaths =
    row.serialPaths && row.serialPaths.length > 0
      ? RunProfileTouchesSchema.safeParse(row.serialPaths)
      : undefined;
  return ProjectRunSettingsSchema.parse({
    projectId: row.projectId,
    ...(row.defaultRunLevel !== null ? { defaultRunLevel: row.defaultRunLevel } : {}),
    serialPaths: serialPaths?.success ? serialPaths.data : [],
    maxParallelChildren: row.maxParallelChildren,
    updatedAt: toTimestamp(new Date(row.updatedAt)),
  });
}

/** Run settings of projects (#BIT-185). */
export class ProjectRunSettingsStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly levels: RunLevelSeedStore,
  ) {}

  async getProjectRunSettings(projectId: string): Promise<ProjectRunSettings | undefined> {
    if (!(await this.scope.canAccessProject(projectId))) return undefined;
    const rows = await this.scope.db
      .select()
      .from(projectRunSettings)
      .where(eq(projectRunSettings.projectId, projectId))
      .limit(1);
    const row = rows[0];
    if (!row) {
      return ProjectRunSettingsSchema.parse({
        projectId,
        serialPaths: [],
        maxParallelChildren: DEFAULT_MAX_PARALLEL_CHILDREN,
      });
    }
    return toProjectRunSettings(row);
  }

  private async assertRunLevelExists(levelKey: string, now: number): Promise<void> {
    const levels = await this.levels.ensureSeeded(now);
    if (levels.some((l) => l.key === levelKey)) return;
    throw new ValidationError("projectRunSettings", [
      {
        code: "custom",
        path: ["defaultRunLevel"],
        message: `Run level "${levelKey}" does not exist in this organisation.`,
        input: levelKey,
      },
    ]);
  }

  async upsertProjectRunSettings(
    projectId: string,
    input: UpsertProjectRunSettingsInput & { now?: number },
  ): Promise<ProjectRunSettings> {
    if (!(await this.scope.canAccessProject(projectId))) {
      throw new NotFoundError("project", projectId);
    }
    const { now = Date.now(), defaultRunLevel, serialPaths, maxParallelChildren } = input;
    const parsed = parseOrThrow(
      UpsertProjectRunSettingsInputSchema,
      omitUndefined({ defaultRunLevel, serialPaths, maxParallelChildren }),
      "upsertProjectRunSettings",
    );

    const [existing] = await this.scope.db
      .select()
      .from(projectRunSettings)
      .where(eq(projectRunSettings.projectId, projectId))
      .limit(1);
    const columns = {
      defaultRunLevel: orNull(firstDefined(parsed.defaultRunLevel, existing?.defaultRunLevel)),
      serialPaths: orNull(firstDefined(parsed.serialPaths, existing?.serialPaths)),
      maxParallelChildren:
        parsed.maxParallelChildren ?? existing?.maxParallelChildren ?? DEFAULT_MAX_PARALLEL_CHILDREN,
      updatedAt: now,
    };
    if (columns.defaultRunLevel !== null) {
      await this.assertRunLevelExists(columns.defaultRunLevel, now);
    }

    const record: ProjectRunSettingsRecord = { projectId, ...columns };
    await this.scope.db
      .insert(projectRunSettings)
      .values(record)
      .onConflictDoUpdate({ target: projectRunSettings.projectId, set: columns });
    return toProjectRunSettings(record);
  }

  async deleteProjectRunSettings(projectId: string): Promise<boolean> {
    if (!(await this.scope.canAccessProject(projectId))) return false;
    const deleted = await this.scope.db
      .delete(projectRunSettings)
      .where(eq(projectRunSettings.projectId, projectId))
      .returning({ projectId: projectRunSettings.projectId });
    return deleted.length > 0;
  }
}
