import { isRecord, orgPath, request } from "./run-orchestration";

/** Organisation role metrics (#BIT-241): runs, bounces and time per role and role version. */

export interface RoleVersionMetrics {
  readonly roleId: string;
  readonly slug: string;
  /** Null for runs recorded before the role version was stamped on runs. */
  readonly roleTemplateVersion: number | null;
  readonly runs: number;
  readonly bounces: number;
  readonly bounceRate: number;
  /** Mean run time in milliseconds over the runs that reported timing; null when none did. */
  readonly avgElapsedMs: number | null;
}

export interface RoleMetricsResponse {
  readonly roles: RoleVersionMetrics[];
}

function isRoleMetricsResponse(body: unknown): body is RoleMetricsResponse {
  return isRecord(body) && Array.isArray(body.roles);
}

/** Stats for every member; `label` limits them to tasks carrying that label. */
export function fetchRoleMetrics(
  orgIdOrSlug: string,
  label: string | undefined,
  signal?: AbortSignal,
): Promise<RoleMetricsResponse> {
  const query = label === undefined ? "" : `?label=${encodeURIComponent(label)}`;
  return request(
    orgPath(orgIdOrSlug, `role-metrics${query}`),
    { signal, withActiveOrg: false, fallback: "Could not load role metrics" },
    isRoleMetricsResponse,
  );
}
