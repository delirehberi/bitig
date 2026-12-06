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

/** Whether the router is enabled and has everything it needs to be called. */
export function isAiRouterConfigured({ enabled, baseUrl, model, hasToken }: OrgAiRouterSettings): boolean {
  return enabled && baseUrl.trim().length > 0 && model.trim().length > 0 && hasToken;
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
  return {
    orgId: settings.orgId,
    baseUrl: settings.baseUrl,
    model: settings.model,
    apiStyle: settings.apiStyle,
    hasToken,
    tokenStatus: hasToken ? "set" : "not set",
    ...(hasToken && settings.tokenLast4 ? { tokenLast4: settings.tokenLast4 } : {}),
    enabled: settings.enabled,
    configured: isAiRouterConfigured(settings),
    ...(settings.updatedBy ? { updatedBy: settings.updatedBy } : {}),
    ...(settings.updatedAt ? { updatedAt: settings.updatedAt } : {}),
  };
}
