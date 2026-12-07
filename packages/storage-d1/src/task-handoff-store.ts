import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { HandoffPacketSchema, defaultIdGenerator, type HandoffPacket, type TaskHandoff } from "@bitig/core";
import { taskHandoffs } from "./org-role-schema";
import { projects, tasks } from "./schema";

function toHandoff(row: typeof taskHandoffs.$inferSelect): TaskHandoff {
  return {
    ...row,
    packet: HandoffPacketSchema.parse(row.packet),
    createdAt: new Date(row.createdAt).toISOString(),
    confirmedAt: row.confirmedAt === null ? null : new Date(row.confirmedAt).toISOString(),
  };
}

export class D1TaskHandoffStore {
  private readonly db;

  constructor(
    d1: D1Database,
    private readonly orgId: string,
  ) {
    this.db = drizzle(d1);
  }

  async list(taskId: string): Promise<TaskHandoff[]> {
    const rows = await this.db
      .select()
      .from(taskHandoffs)
      .where(and(eq(taskHandoffs.orgId, this.orgId), eq(taskHandoffs.taskId, taskId)))
      .orderBy(desc(taskHandoffs.createdAt), desc(taskHandoffs.id));
    return rows.map(toHandoff);
  }

  async latest(taskId: string): Promise<TaskHandoff | undefined> {
    const row = await this.db
      .select()
      .from(taskHandoffs)
      .where(and(eq(taskHandoffs.orgId, this.orgId), eq(taskHandoffs.taskId, taskId)))
      .orderBy(desc(taskHandoffs.createdAt), desc(taskHandoffs.id))
      .limit(1)
      .get();
    return row ? toHandoff(row) : undefined;
  }

  /** `nextRoleId` on an unconfirmed handoff is the router's proposal (#BIT-238). */
  async add(input: {
    taskId: string;
    runId: string;
    sourceRoleId: string;
    packet: HandoffPacket;
    nextRoleId?: string | undefined;
  }): Promise<TaskHandoff> {
    const task = await this.db
      .select({ id: tasks.id })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(eq(tasks.id, input.taskId), eq(projects.orgId, this.orgId)))
      .get();
    if (!task) throw new Error("Handoff task is outside this organisation");
    const row = await this.db
      .insert(taskHandoffs)
      .values({
        ...input,
        packet: HandoffPacketSchema.parse(input.packet),
        id: defaultIdGenerator(),
        orgId: this.orgId,
        createdAt: Date.now(),
      })
      .returning()
      .get();
    return toHandoff(row);
  }

  async confirm(input: { handoff: TaskHandoff; nextRoleId: string; actor: string }): Promise<boolean> {
    const { handoff, nextRoleId, actor } = input;
    const now = Date.now();
    const latest = sql`(SELECT id FROM task_handoffs WHERE org_id = ${this.orgId}
      AND task_id = ${handoff.taskId} ORDER BY created_at DESC, id DESC LIMIT 1)`;
    const scope = and(
      eq(taskHandoffs.id, handoff.id),
      eq(taskHandoffs.orgId, this.orgId),
      eq(taskHandoffs.id, latest),
      isNull(taskHandoffs.confirmedAt),
    );
    const [updated] = await this.db.batch([
      this.db
        .update(tasks)
        .set({ roleId: nextRoleId, updatedBy: actor, updatedAt: now })
        .where(
          and(
            eq(tasks.id, handoff.taskId),
            eq(tasks.roleId, handoff.sourceRoleId),
            sql`EXISTS (SELECT 1 FROM task_handoffs WHERE ${scope})`,
            sql`EXISTS (SELECT 1 FROM projects WHERE projects.id = tasks.project_id AND projects.org_id = ${this.orgId})`,
          ),
        )
        .returning({ id: tasks.id }),
      this.db
        .update(taskHandoffs)
        .set({ confirmedAt: now, confirmedBy: actor, nextRoleId })
        .where(
          and(
            scope,
            sql`EXISTS (SELECT 1 FROM tasks WHERE tasks.id = ${handoff.taskId}
          AND tasks.role_id = ${nextRoleId} AND tasks.updated_at = ${now} AND tasks.updated_by = ${actor})`,
          ),
        ),
    ]);
    return updated.length === 1;
  }
}
