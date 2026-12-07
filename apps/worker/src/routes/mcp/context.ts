import { hasMinimumOrgRole, type OrganisationRole } from "@bitig/core";
import type { registerBitigTools } from "@bitig/mcp-tools";
import { D1WorkQueueStore } from "@bitig/storage-d1";
import type { Context } from "hono";
import { ForbiddenRoleError } from "../../auth";
import type { AppEnv } from "../../index";
import type { buildServiceDeps } from "../t3";

export type ToolHooks = NonNullable<Parameters<typeof registerBitigTools>[2]>;

export interface McpRequest {
  readonly c: Context<AppEnv>;
  readonly t3Deps: ReturnType<typeof buildServiceDeps>;
  /** The most recently initialised MCP client, used to attribute agent actions. */
  readonly clientName: () => string | undefined;
}

export function requireRole(c: Context<AppEnv>, minimum: OrganisationRole, purpose: string): void {
  const role = c.get("orgRole");
  if (!role || !hasMinimumOrgRole(role, minimum)) {
    throw new ForbiddenRoleError(`Forbidden: ${minimum} role required ${purpose}`);
  }
}

export function requireOrganisation(c: Context<AppEnv>, message: string): string {
  const orgId = c.get("orgId");
  if (!orgId) throw new ForbiddenRoleError(message);
  return orgId;
}

/** The signed-in person as a work-queue actor, with the organisation's queue dependencies. */
export function personQueueContext({ c, t3Deps }: McpRequest, purpose: string) {
  const user = c.get("user");
  const orgId = c.get("orgId");
  if (!user || !orgId) {
    throw new ForbiddenRoleError(`Forbidden: a signed-in person is required ${purpose}`);
  }
  return {
    deps: { t3: t3Deps, queueStore: new D1WorkQueueStore(c.env.DB, orgId) },
    actor: {
      id: user.id,
      name: user.displayName,
      ...(user.avatarUrl !== undefined ? { avatarUrl: user.avatarUrl } : {}),
    },
  };
}
