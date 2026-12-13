import type { User } from "@bitig/core";
import type { Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../../index";

const HTTP_NOT_FOUND = 404;

export const RunNotificationEmailSchema = z.strictObject({ enabled: z.boolean() });

export async function getRunNotificationEmail(c: Context<AppEnv>, user: User) {
  const row = await c.env.DB.prepare(
    "SELECT run_notification_email_enabled AS enabled FROM users WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(user.id)
    .first<{ enabled: number }>();
  if (!row) return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
  return c.json({ enabled: row.enabled === 1 });
}

export async function putRunNotificationEmail(c: Context<AppEnv>, user: User, enabled: boolean) {
  const result = await c.env.DB.prepare(
    "UPDATE users SET run_notification_email_enabled = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
  )
    .bind(enabled ? 1 : 0, Date.now(), user.id)
    .run();
  if (result.meta.changes === 0) return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
  if (!enabled) {
    await c.env.DB.prepare("DELETE FROM run_notification_emails WHERE user_id = ? AND sent_at IS NULL")
      .bind(user.id)
      .run();
  }
  return c.json({ enabled });
}
