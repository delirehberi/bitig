import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { StartUmbrellaReadyChildrenInputSchema } from "@bitig/core";
import { getUmbrellaChildrenStatus, startReadyChildrenInT3, stopAllUmbrellaChildren } from "../../t3/service";
import {
  buildServiceDeps,
  handleT3RouteError,
  HTTP_BAD_REQUEST,
  HTTP_CREATED,
  readActor,
  readHostIdQuery,
} from "./shared";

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
    let rawBody: unknown = {};
    const rawText = await c.req.text();
    if (rawText.trim() !== "") {
      try {
        rawBody = JSON.parse(rawText);
      } catch {
        return c.json({ error: "validation_error", message: "Invalid JSON body" }, HTTP_BAD_REQUEST);
      }
    }
    const parsed = StartUmbrellaReadyChildrenInputSchema.safeParse(rawBody);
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
  });
