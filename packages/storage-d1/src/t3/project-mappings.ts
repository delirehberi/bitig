import { eq, inArray } from "drizzle-orm";
import { type T3ProjectMappingRecord, t3ProjectMappings, tasks } from "../schema";
import type { AgentRunStore } from "./agent-runs";
import type { T3ConnectionStore } from "./connections";
import type { ProjectThreadStore } from "./project-threads";
import { ignoreMissingTable, type T3StoreScope } from "./scope";
import {
  isActiveAgentRunState,
  normalizeHostFolderPath,
  NotFoundError,
  ProjectBusyError,
  type T3ProjectMapping,
  T3ProjectMappingSchema,
  toTimestamp,
} from "@bitig/core";

export function toProjectMapping(row: T3ProjectMappingRecord): T3ProjectMapping {
  return T3ProjectMappingSchema.parse({
    projectId: row.projectId,
    ...(row.hostId !== null ? { hostId: row.hostId } : {}),
    t3ProjectId: row.t3ProjectId,
    t3ProjectTitle: row.t3ProjectTitle,
    ...(row.workspaceRoot !== null ? { workspaceRoot: row.workspaceRoot } : {}),
    updatedAt: toTimestamp(new Date(row.updatedAt)),
  });
}

export interface SaveT3ProjectMappingInput {
  projectId: string;
  hostId?: string | null | undefined;
  t3ProjectId: string;
  t3ProjectTitle: string;
  workspaceRoot?: string | null | undefined;
  now?: number;
}

/** Keeps the stored workspace root only while the mapping still points at the same host project. */
function nextWorkspaceRoot(
  input: SaveT3ProjectMappingInput,
  hostId: string | null,
  previous: T3ProjectMapping | undefined,
): string | null {
  if (input.workspaceRoot === null) return null;
  if (input.workspaceRoot !== undefined) return normalizeHostFolderPath(input.workspaceRoot);
  const isSameTarget = (previous?.hostId ?? null) === hostId && previous?.t3ProjectId === input.t3ProjectId;
  return isSameTarget ? (previous.workspaceRoot ?? null) : null;
}

/** Which T3 host project each Bitig project runs in. */
export class T3ProjectMappingStore {
  constructor(
    private readonly scope: T3StoreScope,
    private readonly connections: T3ConnectionStore,
    private readonly runs: AgentRunStore,
    private readonly threads: ProjectThreadStore,
  ) {}

  async assertProjectIdle(projectId: string): Promise<void> {
    if (!(await this.scope.canAccessProject(projectId))) throw new NotFoundError("project", projectId);
    const projectTasks = await ignoreMissingTable(
      this.scope.db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, projectId)),
      [],
    );
    const taskIds = new Set(projectTasks.map((task) => task.id));
    const [runs, threads] = await Promise.all([
      ignoreMissingTable(this.runs.listAgentRuns(), []),
      ignoreMissingTable(this.threads.listProjectThreads(projectId), []),
    ]);
    const projectRuns = runs.filter((run) => taskIds.has(run.taskId));
    if ([...projectRuns, ...threads].some(({ state }) => isActiveAgentRunState(state) || state === "offline")) {
      throw new ProjectBusyError(projectId);
    }
  }

  async listProjectMappings(): Promise<T3ProjectMapping[]> {
    if (!this.scope.explicitOrgScope) {
      const rows = await this.scope.db.select().from(t3ProjectMappings);
      return rows.map(toProjectMapping);
    }
    const rows = await this.scope.db
      .select()
      .from(t3ProjectMappings)
      .where(inArray(t3ProjectMappings.projectId, this.scope.orgProjectIds()));
    return rows.map(toProjectMapping);
  }

  async getProjectMapping(projectId: string): Promise<T3ProjectMapping | undefined> {
    if (!(await this.scope.canAccessProject(projectId))) return undefined;
    const rows = await this.scope.db
      .select()
      .from(t3ProjectMappings)
      .where(eq(t3ProjectMappings.projectId, projectId))
      .limit(1);
    const row = rows[0];
    return row ? toProjectMapping(row) : undefined;
  }

  /** The host for a mapping: the given one, else the stored one, else the organisation's only host. */
  private async resolveMappingHostId(
    hostId: string | null | undefined,
    previous: T3ProjectMapping | undefined,
  ): Promise<string | null> {
    if (hostId !== undefined) return hostId;
    if (previous?.hostId) return previous.hostId;
    return (await this.connections.getConnection())?.id ?? null;
  }

  async upsertProjectMapping(input: SaveT3ProjectMappingInput): Promise<T3ProjectMapping> {
    const { projectId, t3ProjectId, t3ProjectTitle } = input;
    if (!(await this.scope.canAccessProject(projectId))) throw new NotFoundError("project", projectId);
    const updatedAt = input.now ?? Date.now();
    const previous = await this.getProjectMapping(projectId);
    const hostId = await this.resolveMappingHostId(input.hostId, previous);
    if (hostId && !(await this.connections.getConnection(hostId))) throw new NotFoundError("t3_host", hostId);
    if (previous && (previous.hostId !== hostId || previous.t3ProjectId !== t3ProjectId)) {
      await this.assertProjectIdle(projectId);
    }
    const columns = {
      hostId,
      t3ProjectId,
      t3ProjectTitle,
      workspaceRoot: nextWorkspaceRoot(input, hostId, previous),
      updatedAt,
    };
    const record: T3ProjectMappingRecord = { projectId, ...columns };
    await this.scope.db
      .insert(t3ProjectMappings)
      .values(record)
      .onConflictDoUpdate({ target: t3ProjectMappings.projectId, set: columns });
    return toProjectMapping(record);
  }

  async deleteProjectMapping(projectId: string): Promise<void> {
    if (!(await this.scope.canAccessProject(projectId))) throw new NotFoundError("project", projectId);
    await this.assertProjectIdle(projectId);
    await this.scope.db.delete(t3ProjectMappings).where(eq(t3ProjectMappings.projectId, projectId));
  }
}
