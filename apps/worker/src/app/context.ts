import type { StorageProvider } from "@bitig/core";
import { D1Storage } from "@bitig/storage-d1";
import type { Context, MiddlewareHandler } from "hono";
import { dispatchRequestWorkQueues, runInBackground, shouldDispatchWorkQueuesAfter } from "../background";
import { parseConfig, type AppConfig } from "../config";
import type { AppEnv, CreateAppOptions } from "../index";
import { createMailer } from "../mailer";
import { createNostrProfileFetcher } from "../nostr-profile";
import { publishRealtimeEvent, withRealtimeBroadcast } from "../realtime";
import { createT3Fetch } from "../t3/client";

/** Outbound T3 fetch, wrapped with Cloudflare Access headers when both are configured. */
function resolveT3Fetch(config: AppConfig, t3Fetch: typeof fetch | undefined): typeof fetch | undefined {
  const { T3_CF_ACCESS_CLIENT_ID: clientId, T3_CF_ACCESS_CLIENT_SECRET: clientSecret } = config;
  if (clientId.length === 0 || clientSecret.length === 0) return t3Fetch;
  return createT3Fetch(t3Fetch ?? fetch, { clientId, clientSecret });
}

function requestStorage(env: Env, options: CreateAppOptions | undefined): StorageProvider {
  const baseStorage = options?.storageFactory
    ? options.storageFactory(env)
    : new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS });
  return withRealtimeBroadcast(baseStorage, (event, previous) =>
    publishRealtimeEvent(env, event, undefined, { previous }),
  );
}

function setServices(c: Context<AppEnv>, options: CreateAppOptions | undefined): void {
  const config = options?.config ?? parseConfig(c.env);
  c.set("config", config);
  c.set("customStorageFactory", Boolean(options?.storageFactory));
  c.set("projectMemoryVectors", options?.projectMemoryVectors);
  c.set(
    "mailer",
    options?.mailer ??
      createMailer({
        emailBinding: c.env.EMAIL,
        resendApiKey: config.RESEND_API_KEY,
        mailFrom: config.MAIL_FROM,
      }),
  );
  c.set(
    "nostrProfileFetcher",
    options?.nostrProfileFetcher ?? createNostrProfileFetcher({ relays: config.NOSTR_PROFILE_RELAYS }),
  );
  c.set("t3Fetch", resolveT3Fetch(config, options?.t3Fetch));
  c.set("storage", requestStorage(c.env, options));
}

/** Injects per-request services, then dispatches work queues after mutations that can unblock them. */
export function requestContext(options: CreateAppOptions | undefined): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    setServices(c, options);
    await next();
    if (shouldDispatchWorkQueuesAfter(c.req.method, c.req.path, c.res.status)) {
      await runInBackground(
        c,
        dispatchRequestWorkQueues(c.env, {
          orgId: c.get("orgId"),
          config: c.get("config"),
          storage: c.get("storage"),
          t3Fetch: c.get("t3Fetch"),
        }),
      );
    }
  };
}
