import type { OrgRoleView, UpdateOrgRoleInput } from "@bitig/core";
import { isRecord, orgPath, request } from "./run-orchestration";

/** REST client for organisation roles (BIT-229): read for members, edit and merge/ignore/reset for owners. */

export type OrgRoleAction = "merge" | "ignore" | "reset";

export interface OrgRolesResponse {
  readonly roles: OrgRoleView[];
}

export interface OrgRoleResponse {
  readonly role: OrgRoleView;
}

function isOrgRolesResponse(body: unknown): body is OrgRolesResponse {
  return isRecord(body) && Array.isArray(body.roles);
}

function isOrgRoleResponse(body: unknown): body is OrgRoleResponse {
  return isRecord(body) && isRecord(body.role);
}

export function fetchOrgRoles(orgIdOrSlug: string, signal?: AbortSignal): Promise<OrgRolesResponse> {
  return request(
    orgPath(orgIdOrSlug, "roles"),
    { signal, withActiveOrg: false, fallback: "Could not load roles" },
    isOrgRolesResponse,
  );
}

export function updateOrgRole(orgIdOrSlug: string, slug: string, patch: UpdateOrgRoleInput): Promise<OrgRoleResponse> {
  return request(
    orgPath(orgIdOrSlug, `roles/${encodeURIComponent(slug)}`),
    { method: "PATCH", body: patch, withActiveOrg: false, fallback: "Could not save role" },
    isOrgRoleResponse,
  );
}

export function runOrgRoleAction(orgIdOrSlug: string, slug: string, action: OrgRoleAction): Promise<OrgRoleResponse> {
  return request(
    orgPath(orgIdOrSlug, `roles/${encodeURIComponent(slug)}/${action}`),
    { method: "POST", withActiveOrg: false, fallback: "Could not update role" },
    isOrgRoleResponse,
  );
}
