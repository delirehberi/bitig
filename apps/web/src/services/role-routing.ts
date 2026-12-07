import { RoleRoutingSettingsSchema, type RoleRoutingSettings } from "@bitig/core";
import { orgPath, request } from "./run-orchestration";

function isRoleRoutingSettings(body: unknown): body is RoleRoutingSettings {
  return RoleRoutingSettingsSchema.safeParse(body).success;
}

/** Role routing rules and threshold for an organisation (#BIT-236). */
export function fetchRoleRouting(orgIdOrSlug: string, signal?: AbortSignal): Promise<RoleRoutingSettings> {
  return request(
    orgPath(orgIdOrSlug, "role-routing"),
    {
      signal,
      withActiveOrg: false,
      fallback: "Could not load role routing",
    },
    isRoleRoutingSettings,
  );
}

export function saveRoleRouting(orgIdOrSlug: string, input: RoleRoutingSettings): Promise<RoleRoutingSettings> {
  return request(
    orgPath(orgIdOrSlug, "role-routing"),
    {
      method: "PUT",
      body: input,
      withActiveOrg: false,
      fallback: "Could not save role routing",
    },
    isRoleRoutingSettings,
  );
}
