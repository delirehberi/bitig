import {
  IdSchema,
  NotFoundError,
  hasMinimumOrgRole,
  type EntityKind,
  type OrganisationRole,
  type Project,
} from "@bitig/core";
import { D1FeedbackStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import { ForbiddenRoleError } from "../../auth";
import type { AppEnv } from "../../index";

export function assertFeedbackRole(c: Context<AppEnv>, minRole: OrganisationRole): void {
  const role = c.get("orgRole");
  if (!role || !hasMinimumOrgRole(role, minRole)) {
    throw new ForbiddenRoleError(`Forbidden: ${minRole} role required`);
  }
}

export function createScopedFeedbackStore(c: Context<AppEnv>): D1FeedbackStore {
  return new D1FeedbackStore({
    db: c.env.DB,
    orgId: c.get("orgId"),
  });
}

export function resolveFeedbackActor(c: Context<AppEnv>): string | undefined {
  const user = c.get("user");
  if (user) {
    return user.displayName || user.username;
  }
  return c.req.header("X-Bitig-Actor") ?? c.req.header("X-Bitig-Agent") ?? undefined;
}

/** Validates a project id and loads the project, throwing `NotFoundError` when missing. */
export async function requireProject(c: Context<AppEnv>, projectId: string): Promise<Project> {
  if (!IdSchema.safeParse(projectId).success) {
    throw new NotFoundError("project", projectId);
  }
  const project = await c.get("storage").getProject(projectId);
  if (!project) {
    throw new NotFoundError("project", projectId);
  }
  return project;
}

/** Throws `NotFoundError(resource, id)` when `id` is not a valid identifier. */
export function assertValidId(resource: EntityKind, id: string): void {
  if (!IdSchema.safeParse(id).success) {
    throw new NotFoundError(resource, id);
  }
}

export function actorOption(actor: string | undefined): { actor?: string } {
  return actor !== undefined ? { actor } : {};
}

export function reviewedByOption(actor: string | undefined): { reviewedBy?: string } {
  return actor !== undefined ? { reviewedBy: actor } : {};
}
