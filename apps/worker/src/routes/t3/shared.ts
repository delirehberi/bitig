import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { zValidator } from "@hono/zod-validator";
import type { ZodType } from "zod";
import { hasMinimumOrgRole, T3WorkspaceBusyError } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { ForbiddenRoleError } from "../../auth";
import { FailoverConflictError } from "../../failover/continue";
import { createProjectBriefLoader } from "../../project-memory/project-brief";
import { publishRealtimeEvent, withRealtimeBroadcast } from "../../realtime";
import { T3McpError, T3OAuthError } from "../../t3/client/errors";
import { type HostFolderDeps, HostFolderError } from "../../t3/host-folders";
import { T3ModelSwitchConflictError } from "../../t3/runtime";
import type { T3ServiceDeps } from "../../t3/service";

export const HTTP_CREATED = 201;
export const HTTP_NO_CONTENT = 204;
export const HTTP_FOUND = 302;
export const HTTP_BAD_REQUEST = 400;
export const HTTP_CONFLICT = 409;
const HTTP_BAD_GATEWAY = 502;
export const HTTP_OK = 200;

/** Validates the JSON body, answering 400 with the issues when it does not match `schema`. */
export function jsonBody<Schema extends ZodType>(schema: Schema) {
  return zValidator("json", schema, (result, c) => {
    if (!result.success) {
      return c.json({ error: "validation_error", details: result.error.issues }, HTTP_BAD_REQUEST);
    }
    return undefined;
  });
}

export function t3Store(c: Context<AppEnv>): T3D1Store {
  return new T3D1Store(c.env.DB, c.get("orgId"));
}

/** Host project operations change the T3 host, so only the organisation owner may run them (#BIT-148). */
export function requireOrgOwner(c: Context<AppEnv>): void {
  const role = c.get("orgRole");
  if (!role || !hasMinimumOrgRole(role, "owner")) {
    throw new ForbiddenRoleError("owner role required to manage organisation hosts and project mappings");
  }
}

export function buildHostFolderDeps(c: Context<AppEnv>): HostFolderDeps {
  return {
    store: t3Store(c),
    storage: c.get("storage"),
    encryptionKey: c.get("config").T3_ENCRYPTION_KEY,
    fetchFn: c.get("t3Fetch"),
    // Stops the T3 calls when the browser gives up on the request.
    signal: c.req.raw.signal,
  };
}

export function hostFolderErrorResponse(err: unknown, c: Context<AppEnv>): Response {
  if (err instanceof HostFolderError) {
    return c.json({ error: err.code, message: err.message }, err.status);
  }
  return handleT3RouteError(err, c);
}

export function buildServiceDeps(c: Context<AppEnv>): T3ServiceDeps {
  const orgId = c.get("orgId");
  const automaticStorage = withRealtimeBroadcast(
    new D1Storage({
      db: c.env.DB,
      bucket: c.env.ATTACHMENTS,
      ...(orgId !== undefined ? { orgId } : {}),
    }),
    (event, previous) => publishRealtimeEvent(c.env, event, orgId, { previous }),
  );
  return {
    store: new T3D1Store(c.env.DB, orgId),
    storage: c.get("storage"),
    automaticStorage,
    encryptionKey: c.get("config").T3_ENCRYPTION_KEY,
    hierarchyMode: c.get("config").HIERARCHY_MODE,
    fetchFn: c.get("t3Fetch"),
    publishRealtime: (event) => publishRealtimeEvent(c.env, event, orgId),
    projectBrief: createProjectBriefLoader(c.env),
  };
}

export function handleT3RouteError(err: unknown, c: Context<AppEnv>): Response {
  if (err instanceof FailoverConflictError) {
    return c.json({ error: err.code, message: err.message }, HTTP_CONFLICT);
  }
  if (err instanceof T3ModelSwitchConflictError) {
    return c.json({ error: err.code, message: err.message, state: err.state }, HTTP_CONFLICT);
  }
  if (err instanceof T3WorkspaceBusyError) {
    return c.json({ error: "workspace_busy", message: err.message, session: err.session }, HTTP_CONFLICT);
  }
  if (err instanceof T3OAuthError || err instanceof T3McpError) {
    return c.json(
      {
        error: err.code,
        message: err.message,
      },
      HTTP_BAD_GATEWAY,
    );
  }
  throw err;
}

export function readHostIdQuery(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

export function readActor(c: Context<AppEnv>): string {
  return c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent") ?? "you";
}
