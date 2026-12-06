import { Hono } from "hono";
import type { AppEnv } from "../../index";
import { NotFoundError, T3StartOAuthInputSchema, ValidationError } from "@bitig/core";
import { startT3OAuthFlow } from "../../t3/client/oauth";
import { handleT3RouteError, jsonBody, requireOrgOwner, t3Store } from "./shared";
import type { T3D1Store } from "@bitig/storage-d1";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

async function assertReauthorisesRecordedHost(store: T3D1Store, hostId: string, mcpUrl: string): Promise<void> {
  const host = await store.getConnection(hostId);
  if (!host) throw new NotFoundError("t3_host", hostId);
  if (host.mcpUrl !== mcpUrl) {
    throw new ValidationError("t3Host", [{ code: "custom", path: ["mcpUrl"], message: "Reauthorisation must use the recorded host URL. Connect a different host separately." }]);
  }
}

export const oauthStartRouter = new Hono<AppEnv>()
  .post(
    "/oauth/start",
    jsonBody(T3StartOAuthInputSchema),
    async (c) => {
      const encryptionKey = c.get("config").T3_ENCRYPTION_KEY;
      requireOrgOwner(c);
      if (!encryptionKey) {
        throw new ValidationError("startT3OAuth", [
          {
            code: "custom",
            path: ["T3_ENCRYPTION_KEY"],
            message: "T3_ENCRYPTION_KEY is not configured on this Worker",
            input: "",
          },
        ]);
      }

      const { mcpUrl, hostId, label, kind, projectsRoot } = c.req.valid("json");
      const redirectUri = new URL("/api/t3/oauth/callback", c.req.url).toString();
      const store = t3Store(c);

      if (hostId) await assertReauthorisesRecordedHost(store, hostId, mcpUrl);

      try {
        const started = await startT3OAuthFlow({
          mcpUrl,
          redirectUri,
          ...(c.get("t3Fetch") ? { fetchFn: c.get("t3Fetch") } : {}),
        });
        const now = Date.now();
        await store.saveOauthState({
          state: started.state,
          orgId: c.get("orgId"),
          ...(hostId ? { hostId } : {}),
          ...(label ? { label } : {}),
          ...(kind ? { kind } : {}),
          ...(projectsRoot ? { projectsRoot } : {}),
          mcpUrl: started.mcpUrl,
          issuer: started.issuer,
          tokenEndpoint: started.tokenEndpoint,
          clientId: started.clientId,
          codeVerifier: started.codeVerifier,
          redirectUri: started.redirectUri,
          createdAt: now,
          expiresAt: now + OAUTH_STATE_TTL_MS,
        });

        return c.json({
          authorizationUrl: started.authorizationUrl,
          state: started.state,
        });
      } catch (err) {
        return handleT3RouteError(err, c);
      }
    },
  );
