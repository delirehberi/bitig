import type { AiRouterApiStyle, OrgAiRouterSettings } from "@bitig/core";

export interface PublicOrgAiRouterSettings {
  readonly orgId: string;
  readonly baseUrl: string;
  readonly model: string;
  readonly apiStyle: AiRouterApiStyle;
  readonly hasToken: boolean;
  readonly tokenStatus: "set" | "not set";
  readonly tokenLast4?: string | undefined;
  readonly enabled: boolean;
  readonly configured: boolean;
  readonly updatedBy?: string | undefined;
  readonly updatedAt?: string | undefined;
}

export function formatOrgAiRouterSettingsResponse(
  settings: OrgAiRouterSettings | undefined,
  orgId: string,
): PublicOrgAiRouterSettings {
  if (!settings) {
    return {
      orgId,
      baseUrl: "",
      model: "",
      apiStyle: "cloudflare-run",
      hasToken: false,
      tokenStatus: "not set",
      enabled: false,
      configured: false,
    };
  }
  const hasToken = settings.hasToken;
  const configured =
    settings.enabled &&
    settings.baseUrl.trim().length > 0 &&
    settings.model.trim().length > 0 &&
    hasToken;
  return {
    orgId: settings.orgId,
    baseUrl: settings.baseUrl,
    model: settings.model,
    apiStyle: settings.apiStyle,
    hasToken,
    tokenStatus: hasToken ? "set" : "not set",
    ...(hasToken && settings.tokenLast4 ? { tokenLast4: settings.tokenLast4 } : {}),
    enabled: settings.enabled,
    configured,
    ...(settings.updatedBy ? { updatedBy: settings.updatedBy } : {}),
    ...(settings.updatedAt ? { updatedAt: settings.updatedAt } : {}),
  };
}
