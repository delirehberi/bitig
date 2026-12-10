import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import migration from "../migrations/0055_cheerful_viper.sql?raw";
import { D1WhereYouLeftOffStore } from "./where-you-left-off-store";

const ADA = "01a10000-0000-7000-8000-0000000000b1";
const BOB = "01a10000-0000-7000-8000-0000000000b2";
const T0 = Date.parse("2026-12-09T12:00:00.000Z");
const T1 = Date.parse("2026-12-09T13:00:00.000Z");

const SETUP = [
  "DROP TABLE IF EXISTS `where_you_left_off`",
  "DROP TABLE IF EXISTS `users`",
  "CREATE TABLE `users` (`id` text PRIMARY KEY NOT NULL)",
  ...migration.split("--> statement-breakpoint").map((statement) => statement.trim()),
  `INSERT INTO users (id) VALUES ('${ADA}'), ('${BOB}')`,
];

describe("D1WhereYouLeftOffStore", () => {
  const store = new D1WhereYouLeftOffStore(env.DB);

  beforeEach(async () => {
    for (const statement of SETUP) {
      if (statement.length > 0) await env.DB.prepare(statement).run();
    }
  });

  it("returns null until initialized, then keeps the cursor stable across reads", async () => {
    expect(await store.getLastDismissedAt(ADA)).toBeNull();
    expect(await store.initialize(ADA, T0)).toBe(T0);
    expect(await store.initialize(ADA, T1)).toBe(T0);
    expect(await store.getLastDismissedAt(ADA)).toBe(T0);
    expect(await store.getLastDismissedAt(BOB)).toBeNull();
  });

  it("advances the cursor only on dismiss and scopes it per user", async () => {
    await store.initialize(ADA, T0);
    expect(await store.dismiss(ADA, T1)).toBe(T1);
    expect(await store.getLastDismissedAt(ADA)).toBe(T1);
    expect(await store.dismiss(BOB, T0)).toBe(T0);
    expect(await store.getLastDismissedAt(BOB)).toBe(T0);
    expect(await store.getLastDismissedAt(ADA)).toBe(T1);
  });
});
