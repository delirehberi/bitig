import { T3D1Store } from "@bitig/storage-d1";
import { Hono, type Context } from "hono";
import type { z } from "zod";
import type { AppEnv } from "../../index";
import {
  buildEffortValuesByLevel,
  formatOrgAiRouterSettingsResponse,
  testAiRouterEndpoint,
  validateAiRouterBaseUrl,
  validateAiRouterModel,
} from "../../t3/router";
import { readCachedCapabilitiesForOrg } from "../../t3/service";
import { resolveOwnedOrg } from "../org-access";
import { putAiRouterBodySchema, testAiRouterBodySchema } from "./ai-router-schemas";
import { tokenChange, tokenForTest } from "./ai-router-token";
import { parseBody, withUser } from "./handler";

const HTTP_BAD_REQUEST = 400;

type AiRouterRecord = Awaited<ReturnType<T3D1Store["getAiRouterSettingsRecord"]>>;
type SettingsPatch = z.output<typeof putAiRouterBodySchema>;

/** The endpoint named by the request, else the stored one. */
function endpointOf(input: { baseUrl?: string | undefined; model?: string | undefined } | undefined, existing: AiRouterRecord) {
  return {
    baseUrl: validateAiRouterBaseUrl(input?.baseUrl ?? existing?.baseUrl ?? ""),
    model: validateAiRouterModel(input?.model ?? existing?.model ?? ""),
  };
}

/** Fields the request omits keep their stored values. */
function keptSettings(patch: SettingsPatch, existing: AiRouterRecord) {
  const apiStyle = patch.apiStyle ?? existing?.apiStyle;
  const enabled = patch.enabled ?? existing?.enabled;
  return {
    ...endpointOf(patch, existing),
    ...(apiStyle ? { apiStyle } : {}),
    ...(enabled !== undefined ? { enabled } : {}),
  };
}

async function saveSettings(
  c: Context<AppEnv>,
  { orgId, patch, userId }: { orgId: string; patch: SettingsPatch; userId: string },
) {
  const store = new T3D1Store(c.env.DB, orgId);
  const settings = keptSettings(patch, await store.getAiRouterSettingsRecord());
  const token = await tokenChange(c, patch);
  if (token instanceof Response) return token;
  const saved = await store.saveAiRouterSettings({ ...settings, ...token, updatedBy: userId });
  return c.json(formatOrgAiRouterSettingsResponse(saved, orgId));
}

async function testSettings(
  c: Context<AppEnv>,
  orgId: string,
  input: z.output<typeof testAiRouterBodySchema>,
) {
  const store = new T3D1Store(c.env.DB, orgId);
  const existing = await store.getAiRouterSettingsRecord();

  const apiStyle = input?.apiStyle ?? existing?.apiStyle ?? "cloudflare-run";
  const { baseUrl, model } = endpointOf(input, existing);

  const apiToken = await tokenForTest(c, input?.apiToken, existing);
  if (apiToken instanceof Response) return apiToken;

  const [levels, capabilities] = await Promise.all([
    store.listRunLevels(),
    readCachedCapabilitiesForOrg(store, caches.default),
  ]);
  const result = await testAiRouterEndpoint({
    baseUrl,
    model,
    apiToken,
    apiStyle,
    levels,
    effortValuesByLevel: buildEffortValuesByLevel(levels, capabilities),
    fetchFn: c.get("t3Fetch"),
  });

  return c.json(result);
}

export const aiRouterSettingsRouter = new Hono<AppEnv>();

aiRouterSettingsRouter.get(
  "/:id/ai-router",
  withUser<"/:id/ai-router">(async (c, user) => {
    const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
    const settings = await new T3D1Store(c.env.DB, org.id).getAiRouterSettings();
    return c.json(formatOrgAiRouterSettingsResponse(settings, org.id));
  }),
);

aiRouterSettingsRouter.put(
  "/:id/ai-router",
  withUser<"/:id/ai-router">(async (c, user) => {
    const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
    const parsed = await parseBody(c, putAiRouterBodySchema);
    if ("response" in parsed) return parsed.response;
    return saveSettings(c, { orgId: org.id, patch: parsed.data, userId: user.id });
  }),
);

aiRouterSettingsRouter.delete(
  "/:id/ai-router",
  withUser<"/:id/ai-router">(async (c, user) => {
    const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
    await new T3D1Store(c.env.DB, org.id).deleteAiRouterSettings();
    return c.json(formatOrgAiRouterSettingsResponse(undefined, org.id));
  }),
);

aiRouterSettingsRouter.post(
  "/:id/ai-router/test",
  withUser<"/:id/ai-router/test">(async (c, user) => {
    const org = await resolveOwnedOrg(c, c.req.param("id"), user.id);
    const rawBody: unknown = await c.req.json().catch(() => undefined);
    const parsed = testAiRouterBodySchema.safeParse(rawBody === null ? undefined : rawBody);
    if (!parsed.success) {
      return c.json({ error: "validation_error", details: parsed.error.issues }, HTTP_BAD_REQUEST);
    }
    return testSettings(c, org.id, parsed.data);
  }),
);
