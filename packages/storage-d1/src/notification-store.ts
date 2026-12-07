import { and, count, desc, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  NOTIFICATION_PAGE_SIZE,
  defaultIdGenerator,
  formatTaskCode,
  type Notification,
  type NotificationKind,
  type NotificationPage,
  type RunNotificationLevel,
} from "@bitig/core";
import { memberships, notifications, projects, tasks, users } from "./schema";

export interface NotificationTaskScope {
  readonly projectLevel: RunNotificationLevel | null;
  readonly taskLevel: RunNotificationLevel | null;
}

export interface RecordNotificationInput {
  readonly taskId: string;
  readonly kind: NotificationKind;
  readonly body: string;
  /** Skips recipients who already hold this key for the task, until `releaseDedupeKeys`. */
  readonly dedupeKey?: string | undefined;
  readonly excludeUserId?: string | undefined;
}

interface NotificationRow {
  readonly entry: typeof notifications.$inferSelect;
  readonly title: string;
  readonly number: number | null;
  readonly projectKey: string | null;
}

function toNotification({ entry, title, number, projectKey }: NotificationRow): Notification {
  return {
    id: entry.id,
    kind: entry.kind,
    taskId: entry.taskId,
    taskRef: projectKey !== null && number !== null ? formatTaskCode(projectKey, number) : entry.taskId,
    taskTitle: title,
    body: entry.body,
    createdAt: new Date(entry.createdAt).toISOString(),
    readAt: entry.readAt === null ? null : new Date(entry.readAt).toISOString(),
  };
}

/** One organisation's notification center. Reads and updates are always limited to one recipient. */
export class D1NotificationStore {
  private readonly db;

  constructor(
    d1: D1Database,
    private readonly orgId: string,
  ) {
    this.db = drizzle(d1);
  }

  /** The task's notification levels, or undefined when it is not in this organisation. */
  async taskScope(taskId: string): Promise<NotificationTaskScope | undefined> {
    return this.db
      .select({ projectLevel: projects.runNotificationLevel, taskLevel: tasks.runNotificationLevel })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(eq(tasks.id, taskId), eq(projects.orgId, this.orgId)))
      .get();
  }

  /** Writes one row per active member of the organisation; returns how many were written. */
  async record(input: RecordNotificationInput, now = Date.now()): Promise<number> {
    const members = await this.db
      .select({ userId: memberships.userId })
      .from(memberships)
      .innerJoin(users, eq(memberships.userId, users.id))
      .where(and(eq(memberships.orgId, this.orgId), eq(users.status, "active"), isNull(users.deletedAt)));
    const [first, ...rest] = members
      .filter(({ userId }) => userId !== input.excludeUserId)
      .map(({ userId }) =>
        this.db
          .insert(notifications)
          .values({
            id: defaultIdGenerator(),
            orgId: this.orgId,
            userId,
            taskId: input.taskId,
            kind: input.kind,
            body: input.body,
            dedupeKey: input.dedupeKey ?? null,
            createdAt: now,
          })
          .onConflictDoNothing()
          .returning({ id: notifications.id }),
      );
    if (!first) return 0;
    const written = await this.db.batch([first, ...rest]);
    return written.reduce((total, rows) => total + rows.length, 0);
  }

  async releaseDedupeKeys(taskId: string): Promise<void> {
    await this.db
      .update(notifications)
      .set({ dedupeKey: null })
      .where(
        and(eq(notifications.orgId, this.orgId), eq(notifications.taskId, taskId), isNotNull(notifications.dedupeKey)),
      );
  }

  /** Newest first. IDs are time ordered, so `before` is the last ID of the previous page. */
  async list(userId: string, before?: string): Promise<NotificationPage> {
    const rows = await this.db
      .select({ entry: notifications, title: tasks.title, number: tasks.number, projectKey: projects.key })
      .from(notifications)
      .innerJoin(tasks, eq(notifications.taskId, tasks.id))
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(this.ownedBy(userId), before === undefined ? undefined : lt(notifications.id, before)))
      .orderBy(desc(notifications.id))
      .limit(NOTIFICATION_PAGE_SIZE + 1);
    const items = rows.slice(0, NOTIFICATION_PAGE_SIZE).map(toNotification);
    const unread = await this.db
      .select({ value: count() })
      .from(notifications)
      .where(and(this.ownedBy(userId), isNull(notifications.readAt)))
      .get();
    return {
      items,
      unreadCount: unread?.value ?? 0,
      nextBefore: rows.length > NOTIFICATION_PAGE_SIZE ? (items.at(-1)?.id ?? null) : null,
    };
  }

  /** False when the user has no such notification here. */
  async markRead(userId: string, id: string, now = Date.now()): Promise<boolean> {
    const found = await this.db
      .select({ readAt: notifications.readAt })
      .from(notifications)
      .where(and(this.ownedBy(userId), eq(notifications.id, id)))
      .get();
    if (!found) return false;
    if (found.readAt === null) {
      await this.db.update(notifications).set({ readAt: now }).where(eq(notifications.id, id));
    }
    return true;
  }

  async markAllRead(userId: string, now = Date.now()): Promise<void> {
    await this.db
      .update(notifications)
      .set({ readAt: now })
      .where(and(this.ownedBy(userId), isNull(notifications.readAt)));
  }

  private ownedBy(userId: string) {
    return and(eq(notifications.userId, userId), eq(notifications.orgId, this.orgId));
  }
}

/** Deletes every organisation's notifications created before `cutoff`, read or not. */
export async function purgeNotificationsBefore(d1: D1Database, cutoff: number): Promise<void> {
  await drizzle(d1).delete(notifications).where(lt(notifications.createdAt, cutoff));
}
