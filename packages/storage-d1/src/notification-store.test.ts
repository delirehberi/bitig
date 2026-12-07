import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { NOTIFICATION_PAGE_SIZE } from "@bitig/core";
import migration from "../migrations/0052_new_oracle.sql?raw";
import { D1NotificationStore } from "./notification-store";

const ORG = "01a10000-0000-7000-8000-000000000001";
const OTHER_ORG = "01a10000-0000-7000-8000-000000000002";
const TASK = "01a10000-0000-7000-8000-0000000000aa";
const ADA = "01a10000-0000-7000-8000-0000000000b1";
const GONE = "01a10000-0000-7000-8000-0000000000b2";

/** Only the columns the store reads, then the notifications migration on top. */
const SETUP = [
  ...["notifications", "memberships", "tasks", "projects", "users", "organisations"].map(
    (table) => `DROP TABLE IF EXISTS \`${table}\``,
  ),
  "CREATE TABLE organisations (id text PRIMARY KEY)",
  "CREATE TABLE users (id text PRIMARY KEY, status text NOT NULL, deleted_at integer)",
  "CREATE TABLE memberships (org_id text NOT NULL, user_id text NOT NULL)",
  "CREATE TABLE projects (id text PRIMARY KEY, org_id text NOT NULL, key text, run_notification_level text)",
  "CREATE TABLE tasks (id text PRIMARY KEY, project_id text NOT NULL, title text NOT NULL, number integer, run_notification_level text)",
  ...migration.split("--> statement-breakpoint"),
  `INSERT INTO organisations VALUES ('${ORG}'), ('${OTHER_ORG}')`,
  `INSERT INTO users VALUES ('${ADA}', 'active', NULL), ('${GONE}', 'disabled', NULL)`,
  `INSERT INTO memberships VALUES ('${ORG}', '${ADA}'), ('${ORG}', '${GONE}')`,
  `INSERT INTO projects VALUES ('p', '${ORG}', NULL, 'milestones')`,
  `INSERT INTO tasks VALUES ('${TASK}', 'p', 'Ship it', NULL, NULL)`,
];

describe("D1NotificationStore", () => {
  const store = new D1NotificationStore(env.DB, ORG);

  beforeEach(async () => {
    await env.DB.batch(SETUP.map((statement) => env.DB.prepare(statement.trim())));
  });

  it("writes for active members only and never for the excluded one", async () => {
    expect(await store.record({ taskId: TASK, kind: "comment", body: "hi" })).toBe(1);
    expect(await store.record({ taskId: TASK, kind: "comment", body: "hi", excludeUserId: ADA })).toBe(0);
    expect((await store.list(GONE)).items).toEqual([]);
  });

  it("does not see another organisation's tasks or entries", async () => {
    await store.record({ taskId: TASK, kind: "comment", body: "private" });
    const other = new D1NotificationStore(env.DB, OTHER_ORG);

    expect(await other.taskScope(TASK)).toBeUndefined();
    expect(await other.list(ADA)).toEqual({ items: [], unreadCount: 0, nextBefore: null });
  });

  it("pages newest first and names a task without a code by its ID", async () => {
    for (let index = 0; index <= NOTIFICATION_PAGE_SIZE; index += 1) {
      await store.record({ taskId: TASK, kind: "comment", body: String(index) });
    }

    const first = await store.list(ADA);
    expect(first.items).toHaveLength(NOTIFICATION_PAGE_SIZE);
    expect(first.unreadCount).toBe(NOTIFICATION_PAGE_SIZE + 1);
    expect(first.items[0]).toMatchObject({ body: String(NOTIFICATION_PAGE_SIZE), taskRef: TASK });

    const rest = await store.list(ADA, first.nextBefore ?? undefined);
    expect(rest.items.map((item) => item.body)).toEqual(["0"]);
    expect(rest.nextBefore).toBeNull();
  });
});
