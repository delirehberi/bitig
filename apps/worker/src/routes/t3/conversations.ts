import { type Context, Hono } from "hono";
import type { AppEnv } from "../../index";
import {
  RespondT3PendingRequestInputSchema,
  SendProjectT3MessageInputSchema,
  UpdateProjectT3ThreadInputSchema,
} from "@bitig/core";
import { respondToProjectT3Request } from "../../t3/service/project-thread-requests";
import { readProjectT3ThreadRunLogPage } from "../../t3/run-log";
import {
  readProjectT3ThreadMessages,
  sendProjectT3Message,
  settleProjectT3Thread,
  updateProjectT3Thread,
} from "../../t3/service";
import {
  buildServiceDeps,
  handleT3RouteError,
  HTTP_BAD_REQUEST,
  HTTP_CREATED,
  HTTP_NO_CONTENT,
  jsonBody,
  readHostIdQuery,
} from "./shared";

function parseAfterPositionQuery(
  c: Context<AppEnv>,
):
  | { readonly ok: true; readonly afterPosition: number | undefined }
  | { readonly ok: false; readonly response: Response } {
  const rawAfter = c.req.query("after")?.trim();
  if (rawAfter === undefined || rawAfter === "") {
    return { ok: true, afterPosition: undefined };
  }
  if (!/^\d+$/u.test(rawAfter)) {
    return {
      ok: false,
      response: c.json(
        { error: "validation_error", message: "Query parameter 'after' must be a non-negative integer" },
        HTTP_BAD_REQUEST,
      ),
    };
  }
  const afterPosition = Number(rawAfter);
  if (!Number.isSafeInteger(afterPosition)) {
    return {
      ok: false,
      response: c.json(
        { error: "validation_error", message: "Query parameter 'after' must be a non-negative integer" },
        HTTP_BAD_REQUEST,
      ),
    };
  }
  return { ok: true, afterPosition };
}

/**
 * Routes on one conversation, mounted for project threads and for conversations without a project
 * (#BIT-277); a missing `:projectId` selects the latter.
 */
export const conversationRouter = new Hono<AppEnv>()
  .post("/:threadId/respond", jsonBody(RespondT3PendingRequestInputSchema), async (c) => {
    try {
      return c.json(
        await respondToProjectT3Request(
          buildServiceDeps(c),
          {
            projectId: c.req.param("projectId") ?? null,
            threadId: c.req.param("threadId"),
            hostId: readHostIdQuery(c.req.query("hostId")),
          },
          c.req.valid("json"),
        ),
      );
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .patch("/:threadId", jsonBody(UpdateProjectT3ThreadInputSchema), async (c) => {
    const input = c.req.valid("json");
    try {
      const thread = await updateProjectT3Thread(
        buildServiceDeps(c),
        {
          projectId: c.req.param("projectId") ?? null,
          threadId: c.req.param("threadId"),
          hostId: readHostIdQuery(c.req.query("hostId")),
        },
        input,
      );
      return c.json(thread);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/:threadId/settle", async (c) => {
    try {
      await settleProjectT3Thread(
        buildServiceDeps(c),
        c.req.param("projectId") ?? null,
        c.req.param("threadId"),
        readHostIdQuery(c.req.query("hostId")),
      );
      return c.body(null, HTTP_NO_CONTENT);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .get("/:threadId/messages", async (c) => {
    const parsedAfter = parseAfterPositionQuery(c);
    if (!parsedAfter.ok) return parsedAfter.response;
    try {
      const result = await readProjectT3ThreadMessages(
        buildServiceDeps(c),
        c.req.param("projectId") ?? null,
        c.req.param("threadId"),
        {
          hostId: readHostIdQuery(c.req.query("hostId")),
          ...(parsedAfter.afterPosition !== undefined ? { afterPosition: parsedAfter.afterPosition } : {}),
        },
      );
      return c.json(result);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .get("/:threadId/run-log", async (c) => {
    const parsedAfter = parseAfterPositionQuery(c);
    if (!parsedAfter.ok) return parsedAfter.response;
    try {
      const page = await readProjectT3ThreadRunLogPage(
        buildServiceDeps(c),
        c.req.param("projectId") ?? null,
        c.req.param("threadId"),
        {
          hostId: readHostIdQuery(c.req.query("hostId")),
          ...(parsedAfter.afterPosition !== undefined ? { afterPosition: parsedAfter.afterPosition } : {}),
          signal: c.req.raw.signal,
        },
      );
      return c.json(page);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .post("/:threadId/messages", jsonBody(SendProjectT3MessageInputSchema), async (c) => {
    const input = c.req.valid("json");
    try {
      const thread = await sendProjectT3Message(
        buildServiceDeps(c),
        c.req.param("projectId") ?? null,
        c.req.param("threadId"),
        { body: input.body, modelSelection: input.modelSelection, hostId: readHostIdQuery(c.req.query("hostId")) },
      );
      return c.json(thread, HTTP_CREATED);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  });
