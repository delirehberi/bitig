import type { User } from "@bitig/core";
import type { Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "../../index";

const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;

/** Answers 401 unless a person is signed in, and hands them to the handler. */
export function withUser<Path extends string>(
  handler: (c: Context<AppEnv, Path>, user: User) => Promise<Response>,
) {
  return async (c: Context<AppEnv, Path>): Promise<Response> => {
    const user = c.get("user");
    if (!user) {
      return c.json({ error: "unauthorized" }, HTTP_UNAUTHORIZED);
    }
    return handler(c, user);
  };
}

/** The validated JSON body, or the 400 response to return. */
export async function parseBody<Schema extends z.ZodType>(
  c: Context<AppEnv>,
  schema: Schema,
): Promise<{ data: z.output<Schema> } | { response: Response }> {
  const rawBody: unknown = await c.req.json().catch(() => null);
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return { response: c.json({ error: "validation_error", details: parsed.error.issues }, HTTP_BAD_REQUEST) };
  }
  return { data: parsed.data };
}
