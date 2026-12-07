import { NotFoundError, ProjectBusyError, ValidationError } from "@bitig/core";
import type { Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { ForbiddenRoleError } from "../auth";
import type { AppEnv } from "../index";
import { MailerError } from "../mailer";

const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_INTERNAL_ERROR = 500;
const HTTP_BAD_GATEWAY = 502;

/** The response for a domain error, or `undefined` when the error is not one. */
function domainErrorResponse(err: Error, c: Context<AppEnv>): Response | undefined {
  if (err instanceof ProjectBusyError) {
    return c.json({ error: "project_busy", message: err.message }, HTTP_CONFLICT);
  }
  if (err instanceof ForbiddenRoleError) {
    return c.json({ error: "forbidden", message: err.message }, HTTP_FORBIDDEN);
  }
  if (err instanceof NotFoundError) {
    return c.json({ error: "not_found", message: err.message }, HTTP_NOT_FOUND);
  }
  if (err instanceof ValidationError) {
    // `details` matches the route validators' shape, so API clients can rebuild the error.
    return c.json(
      { error: "validation_error", message: err.message, details: err.issues },
      HTTP_BAD_REQUEST,
    );
  }
  return undefined;
}

function handleError(err: Error, c: Context<AppEnv>): Response {
  const domain = domainErrorResponse(err, c);
  if (domain) return domain;
  if (err instanceof MailerError) {
    return c.json(
      {
        error: "email_delivery_failed",
        message:
          "Could not send verification email. Ensure Cloudflare Email Sending is enabled for the sender domain or RESEND_API_KEY is configured.",
      },
      HTTP_BAD_GATEWAY,
    );
  }
  if (err instanceof HTTPException) {
    return err.getResponse();
  }
  // Log the details server-side; never leak internals to the client.
  console.error("unhandled worker error", { path: c.req.path, error: err });
  return c.json({ error: "internal_error" }, HTTP_INTERNAL_ERROR);
}

export function registerErrorHandlers(app: Hono<AppEnv>): void {
  app.notFound((c) => c.json({ error: "not_found" }, HTTP_NOT_FOUND));
  app.onError(handleError);
}
