import { zValidator } from "@hono/zod-validator";
import { IdSchema } from "@bitig/core";
import { D1NotificationStore } from "@bitig/storage-d1";
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../index";
import { rejectInvalid } from "./request";

const HTTP_NO_CONTENT = 204;
const HTTP_NOT_FOUND = 404;

const ListQuerySchema = z.strictObject({ before: IdSchema.optional(), orgId: z.string().optional() });

/** The signed-in user's notifications in the active organisation, which `apiAuth` verified. */
function recipient(c: Context<AppEnv>): { store: D1NotificationStore; userId: string } | undefined {
  const user = c.get("user");
  const orgId = c.get("orgId");
  return user && orgId ? { store: new D1NotificationStore(c.env.DB, orgId), userId: user.id } : undefined;
}

/** The notification center (#BIT-317). Read-only for content: the worker writes the entries. */
export const notificationsRouter = new Hono<AppEnv>()
  .get("/", zValidator("query", ListQuerySchema, rejectInvalid), async (c) => {
    const target = recipient(c);
    if (!target) return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    return c.json(await target.store.list(target.userId, c.req.valid("query").before));
  })
  .post("/read-all", async (c) => {
    const target = recipient(c);
    if (!target) return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    await target.store.markAllRead(target.userId);
    return c.body(null, HTTP_NO_CONTENT);
  })
  .post("/:id/read", async (c) => {
    const target = recipient(c);
    if (!target || !(await target.store.markRead(target.userId, c.req.param("id")))) {
      return c.json({ error: "not_found" }, HTTP_NOT_FOUND);
    }
    return c.body(null, HTTP_NO_CONTENT);
  });
