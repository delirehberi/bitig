import { RoleTransitionSettingsSchema, type RoleTransitionSettings } from "@bitig/core";
import { orgPath, request } from "./run-orchestration";

function isRoleTransitionSettings(body: unknown): body is RoleTransitionSettings {
  return RoleTransitionSettingsSchema.safeParse(body).success;
}

/** Automatic handoffs and the hop limit for an organisation (#BIT-238). */
export function fetchRoleTransitions(orgIdOrSlug: string, signal?: AbortSignal): Promise<RoleTransitionSettings> {
  return request(
    orgPath(orgIdOrSlug, "role-transitions"),
    {
      signal,
      withActiveOrg: false,
      fallback: "Could not load role transitions",
    },
    isRoleTransitionSettings,
  );
}

export function saveRoleTransitions(
  orgIdOrSlug: string,
  input: RoleTransitionSettings,
): Promise<RoleTransitionSettings> {
  return request(
    orgPath(orgIdOrSlug, "role-transitions"),
    {
      method: "PUT",
      body: input,
      withActiveOrg: false,
      fallback: "Could not save role transitions",
    },
    isRoleTransitionSettings,
  );
}
