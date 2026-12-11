import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { StartUmbrellaReadyChildrenInputSchema, SyncUmbrellaFromBaseInputSchema } from "@bitig/core";
import {
  getUmbrellaChildrenStatus,
  startReadyChildrenInT3,
  stopAllUmbrellaChildren,
  syncUmbrellaFromBase,
} from "../../t3/service";
import {
  buildServiceDeps,
  handleT3RouteError,
  HTTP_BAD_REQUEST,
  HTTP_CREATED,
  readActor,
  readHostIdQuery,
} from "./shared";

async function readJsonBody(c: {
  req: { text: () => Promise<string> };
}): Promise<{ ok: true; body: unknown } | { ok: false; response: Response }> {
  const rawText = await c.req.text();
  if (rawText.trim() === "") return { ok: true, body: {} };
  try {
    return { ok: true, body: JSON.parse(rawText) as unknown };
  } catch {
    return {
      ok: false,
      response: Response.json(
        { error: "validation_error", message: "Invalid JSON body" },
        { status: HTTP_BAD_REQUEST },
      ),
    };
  }
}

export const taskChildrenRouter = new Hono<AppEnv>()
  .get("/:id/children", async (c) => {
    const id = c.req.param("id");
    try {
      const status = await getUmbrellaChildrenStatus(buildServiceDeps(c), id, {
        hostId: readHostIdQuery(c.req.query("hostId")),
      });
      return c.json(status);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/:id/children/start-ready", async (c) => {
    const id = c.req.param("id");
    const body = await readJsonBody(c);
    if (!body.ok) return body.response;
    const parsed = StartUmbrellaReadyChildrenInputSchema.safeParse(body.body);
    if (!parsed.success) {
      return c.json({ error: "validation_error", details: parsed.error.issues }, HTTP_BAD_REQUEST);
    }
    const actor = readActor(c);
    try {
      const result = await startReadyChildrenInT3(buildServiceDeps(c), {
        parentTaskRef: id,
        max: parsed.data.max,
        actor,
      });
      return c.json(result, HTTP_CREATED);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/:id/children/stop", async (c) => {
    const id = c.req.param("id");
    try {
      const result = await stopAllUmbrellaChildren(buildServiceDeps(c), id);
      return c.json(result);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/:id/sync-from-base", async (c) => {
    const id = c.req.param("id");
    const body = await readJsonBody(c);
    if (!body.ok) return body.response;
    const parsed = SyncUmbrellaFromBaseInputSchema.safeParse({
      ...(typeof body.body === "object" && body.body !== null ? body.body : {}),
      parentTaskId: id,
    });
    if (!parsed.success) {
      return c.json({ error: "validation_error", details: parsed.error.issues }, HTTP_BAD_REQUEST);
    }
    try {
      const result = await syncUmbrellaFromBase(buildServiceDeps(c), parsed.data);
      return c.json(result);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  });
