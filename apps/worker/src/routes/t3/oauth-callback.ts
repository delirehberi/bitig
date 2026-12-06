import { type Context, Hono } from "hono";
import type { AppEnv } from "../../index";
import { NotFoundError, type RealtimeEvent } from "@bitig/core";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { publishRealtimeEvent, withRealtimeBroadcast } from "../../realtime";
import { exchangeT3OAuthCode } from "../../t3/client/oauth";
import { encryptT3Token } from "../../t3/crypto";
import { drainAllQueuedT3Runs } from "../../t3/service";
import { handleT3RouteError, HTTP_BAD_REQUEST, HTTP_FOUND } from "./shared";

type OAuthState = NonNullable<Awaited<ReturnType<T3D1Store["consumeOauthState"]>>>;

function readTrimmedQuery(c: Context<AppEnv>, name: string): string {
  return c.req.query(name)?.trim() ?? "";
}

function settingsRedirect(c: Context<AppEnv>, params: Readonly<Record<string, string>>): Response {
  const redirectUrl = new URL("/settings", c.req.url);
  for (const [key, value] of Object.entries(params)) {
    redirectUrl.searchParams.set(key, value);
  }
  return c.redirect(redirectUrl.toString(), HTTP_FOUND);
}

/** Exchanges the code for a token and saves the encrypted connection of the flow's organisation. */
async function connectHost(
  c: Context<AppEnv>,
  oauthState: OAuthState,
  exchange: { readonly code: string; readonly encryptionKey: string; readonly now: number },
): Promise<void> {
  const orgStore = new T3D1Store(c.env.DB, oauthState.orgId);
  if (oauthState.hostId && !(await orgStore.getConnection(oauthState.hostId))) {
    throw new NotFoundError("t3_host", oauthState.hostId);
  }
  const tokenResult = await exchangeT3OAuthCode({
    tokenEndpoint: oauthState.tokenEndpoint,
    code: exchange.code,
    redirectUri: oauthState.redirectUri,
    clientId: oauthState.clientId,
    codeVerifier: oauthState.codeVerifier,
    resource: oauthState.mcpUrl,
    ...(c.get("t3Fetch") ? { fetchFn: c.get("t3Fetch") } : {}),
  });

  const encrypted = await encryptT3Token(tokenResult.accessToken, exchange.encryptionKey);
  await orgStore.saveConnection({
    ...(oauthState.hostId ? { id: oauthState.hostId } : {}),
    orgId: oauthState.orgId,
    ...(oauthState.label ? { label: oauthState.label } : {}),
    kind: oauthState.kind,
    projectsRoot: oauthState.projectsRoot,
    mcpUrl: oauthState.mcpUrl,
    issuer: oauthState.issuer,
    clientId: oauthState.clientId,
    encryptedAccessToken: encrypted.ciphertext,
    tokenIv: encrypted.iv,
    scope: tokenResult.scope,
    expiresAt: exchange.now + tokenResult.expiresInSeconds * 1000,
    now: exchange.now,
  });
}

/** Launches the runs that were waiting for the host. Failures leave them queued. */
async function drainOrgQueue(c: Context<AppEnv>, orgId: string, encryptionKey: string): Promise<void> {
  const publishRealtime = (event: RealtimeEvent) => publishRealtimeEvent(c.env, event, orgId);
  const storage = c.get("customStorageFactory")
    ? c.get("storage")
    : withRealtimeBroadcast(
        new D1Storage({ db: c.env.DB, bucket: c.env.ATTACHMENTS, orgId }),
        publishRealtime,
      );
  await drainAllQueuedT3Runs({
    store: new T3D1Store(c.env.DB, orgId),
    storage,
    encryptionKey,
    hierarchyMode: c.get("config").HIERARCHY_MODE,
    fetchFn: c.get("t3Fetch"),
    publishRealtime,
  }).catch(() => undefined);
}

/**
 * Unauthenticated OAuth callback router. Browser top-level redirects from the T3
 * OAuth server do not carry Bitig's `SameSite=Strict` session cookie, so this
 * endpoint authenticates the flow using the single-use 256-bit `state` record
 * and PKCE `code_verifier` stored in D1.
 */
export const t3OauthCallbackRouter = new Hono<AppEnv>().get("/", async (c) => {
  const oauthError = c.req.query("error");
  if (oauthError) {
    return settingsRedirect(c, { t3: "error", reason: c.req.query("error_description") ?? oauthError });
  }

  const state = readTrimmedQuery(c, "state");
  const code = readTrimmedQuery(c, "code");
  if (!state || !code) {
    return c.json(
      { error: "validation_error", message: "Missing OAuth state or authorization code" },
      HTTP_BAD_REQUEST,
    );
  }

  const encryptionKey = c.get("config").T3_ENCRYPTION_KEY;
  if (!encryptionKey) {
    return c.json(
      { error: "configuration_error", message: "T3_ENCRYPTION_KEY is not configured" },
      HTTP_BAD_REQUEST,
    );
  }

  const store = new T3D1Store(c.env.DB);
  const now = Date.now();
  const stateRecord = await store.consumeOauthState(state, now);
  if (!stateRecord) {
    return c.json(
      { error: "invalid_state", message: "OAuth state is invalid or has expired" },
      HTTP_BAD_REQUEST,
    );
  }

  try {
    await connectHost(c, stateRecord, { code, encryptionKey, now });
    await drainOrgQueue(c, stateRecord.orgId, encryptionKey);
    return settingsRedirect(c, {
      t3: "connected",
      t3_action: stateRecord.hostId ? "reauth" : "new",
      t3_kind: stateRecord.kind,
    });
  } catch (err) {
    return handleT3RouteError(err, c);
  }
});
