import { and, asc, eq, isNull } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { defaultIdGenerator, type DetectedWorkStall, parseOrThrow, type WorkStall, WorkStallSchema } from "@bitig/core";
import { type WorkStallRecord, workStalls } from "./schema";
import { isoAt } from "./work-queue-records";

function toWorkStall(row: WorkStallRecord): WorkStall {
  return parseOrThrow(
    WorkStallSchema,
    {
      id: row.id,
      subject: row.subject,
      subjectId: row.subjectId,
      taskId: row.taskId,
      queueId: row.queueId,
      queueEntryId: row.queueEntryId,
      code: row.code,
      reason: row.reason,
      since: isoAt(row.since),
      detectedAt: isoAt(row.detectedAt),
      updatedAt: isoAt(row.updatedAt),
      clearedAt: row.clearedAt === null ? null : isoAt(row.clearedAt),
    },
    "work stall",
  );
}

function subjectKey({ subject, subjectId }: Pick<WorkStall, "subject" | "subjectId">): string {
  return `${subject}:${subjectId}`;
}

/** The fields that may change while a stall stays the same stall. `since` keeps its first value. */
function mutableFields({ code, reason, queueId, queueEntryId }: DetectedWorkStall) {
  return { code, reason, queueId, queueEntryId };
}

function hasChanged(open: WorkStall, detected: DetectedWorkStall): boolean {
  return (
    open.code !== detected.code ||
    open.reason !== detected.reason ||
    open.queueId !== detected.queueId ||
    open.queueEntryId !== detected.queueEntryId
  );
}

/** The stalls of one organisation (#BIT-456). Cleared stalls stay as history. */
export class D1WorkStallStore {
  private readonly db: DrizzleD1Database;

  constructor(
    d1: D1Database,
    private readonly orgId: string,
  ) {
    this.db = drizzle(d1);
  }

  async listOpen(): Promise<WorkStall[]> {
    const rows = await this.db
      .select()
      .from(workStalls)
      .where(and(eq(workStalls.orgId, this.orgId), isNull(workStalls.clearedAt)))
      .orderBy(asc(workStalls.since), asc(workStalls.id));
    return rows.map(toWorkStall);
  }

  async get(id: string): Promise<WorkStall | undefined> {
    const row = await this.db
      .select()
      .from(workStalls)
      .where(and(eq(workStalls.id, id), eq(workStalls.orgId, this.orgId)))
      .get();
    return row && toWorkStall(row);
  }

  /**
   * Makes the stored open stalls match `detected` and resolves to the ones that changed. `open` is the
   * list that was read before detection: a stall another sweep opened since is not cleared by this one.
   */
  async sync(open: readonly WorkStall[], detected: readonly DetectedWorkStall[], now: number): Promise<WorkStall[]> {
    const openByKey = new Map(open.map((stall) => [subjectKey(stall), stall]));
    const detectedKeys = new Set(detected.map(subjectKey));
    const changes = [
      ...detected.map((stall) => this.save(openByKey.get(subjectKey(stall)), stall, now)),
      ...open
        .filter((stall) => !detectedKeys.has(subjectKey(stall)))
        .map((stall) => this.update(stall.id, { updatedAt: now, clearedAt: now })),
    ];
    return (await Promise.all(changes)).flat();
  }

  private async save(stored: WorkStall | undefined, stall: DetectedWorkStall, now: number): Promise<WorkStall[]> {
    if (!stored) return this.open(stall, now);
    return hasChanged(stored, stall) ? this.update(stored.id, { ...mutableFields(stall), updatedAt: now }) : [];
  }

  /** Resolves to nothing when a concurrent sweep opened the same stall first. */
  private async open(stall: DetectedWorkStall, now: number): Promise<WorkStall[]> {
    const { subject, subjectId, taskId, since } = stall;
    const rows = await this.db
      .insert(workStalls)
      .values({
        id: defaultIdGenerator(),
        orgId: this.orgId,
        subject,
        subjectId,
        taskId,
        ...mutableFields(stall),
        since: Date.parse(since),
        detectedAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning();
    return rows.map(toWorkStall);
  }

  private async update(
    id: string,
    values: Partial<Pick<WorkStallRecord, "code" | "reason" | "queueId" | "queueEntryId" | "clearedAt">> & {
      readonly updatedAt: number;
    },
  ): Promise<WorkStall[]> {
    const rows = await this.db
      .update(workStalls)
      .set(values)
      .where(and(eq(workStalls.id, id), eq(workStalls.orgId, this.orgId), isNull(workStalls.clearedAt)))
      .returning();
    return rows.map(toWorkStall);
  }
}
