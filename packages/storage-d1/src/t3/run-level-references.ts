import { and, inArray } from "drizzle-orm";
import { projectRunSettings, taskRunProfiles } from "../schema";
import { ignoreMissingTable, type T3StoreScope } from "./scope";

/** Tasks and projects that use a run level. */
export class RunLevelReferenceStore {
  constructor(
    private readonly scope: T3StoreScope,
  ) {}

  async find(levelKeys: readonly string[]): Promise<{
    taskIds: string[];
    projectIds: string[];
  }> {
    if (levelKeys.length === 0) {
      return { taskIds: [], projectIds: [] };
    }
    const [taskRefs, projectRefs] = await Promise.all([
      ignoreMissingTable(
        this.scope.db
          .select({ taskId: taskRunProfiles.taskId })
          .from(taskRunProfiles)
          .where(
            and(
              inArray(taskRunProfiles.taskId, this.scope.orgTaskIds()),
              inArray(taskRunProfiles.levelKey, [...levelKeys]),
            ),
          ),
        [],
      ),
      ignoreMissingTable(
        this.scope.db
          .select({ projectId: projectRunSettings.projectId })
          .from(projectRunSettings)
          .where(
            and(
              inArray(projectRunSettings.projectId, this.scope.orgProjectIds()),
              inArray(projectRunSettings.defaultRunLevel, [...levelKeys]),
            ),
          ),
        [],
      ),
    ]);

    return {
      taskIds: taskRefs.map((r) => r.taskId),
      projectIds: projectRefs.map((r) => r.projectId),
    };
  }

  async reassign(
    fromKeys: readonly string[],
    toKey: string,
    now: number,
  ): Promise<void> {
    if (fromKeys.length === 0) return;
    await this.scope.db
      .update(taskRunProfiles)
      .set({ levelKey: toKey, updatedAt: now })
      .where(
        and(
          inArray(taskRunProfiles.taskId, this.scope.orgTaskIds()),
          inArray(taskRunProfiles.levelKey, [...fromKeys]),
        ),
      );

    await this.scope.db
      .update(projectRunSettings)
      .set({ defaultRunLevel: toKey, updatedAt: now })
      .where(
        and(
          inArray(projectRunSettings.projectId, this.scope.orgProjectIds()),
          inArray(projectRunSettings.defaultRunLevel, [...fromKeys]),
        ),
      );
  }
}
