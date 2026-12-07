import { Hono } from "hono";
import type {
  HierarchyMode,
  OrganisationRole,
  StorageMode,
  StorageProvider,
  User,
} from "@bitig/core";
import { registerApiRoutes } from "./app/api-routes";
import { requestContext } from "./app/context";
import { registerErrorHandlers } from "./app/errors";
import { registerMachineRoutes } from "./app/machine-routes";
import { registerPublicRoutes } from "./app/public-routes";
import { registerSecurityHeaders } from "./app/security";
import { runScheduledActiveRunReconciliation, runScheduledWorkQueues } from "./background";
import type { AppConfig } from "./config";
import type { Mailer } from "./mailer";
import type { NostrProfileFetcher } from "./nostr-profile";
import { runScheduledFeedbackCleanup } from "./routes/feedback";

export interface AppEnv {
  Bindings: Env;
  Variables: {
    config: AppConfig;
    storage: StorageProvider;
    customStorageFactory: boolean;
    t3Fetch: typeof fetch | undefined;
    mailer: Mailer;
    nostrProfileFetcher: NostrProfileFetcher;
    user: User | undefined;
    sessionId: string | undefined;
    orgId: string | undefined;
    orgRole: OrganisationRole | undefined;
    feedbackAllowedOrigins: string[] | undefined;
  };
}

export interface HealthResponse {
  status: "ok";
  version: string;
  storageMode: StorageMode;
  hierarchyMode: HierarchyMode;
}

export interface VersionResponse {
  version: string;
  commit: string;
  dirty: boolean;
  buildId: string;
  builtAt: string;
}

export interface CreateAppOptions {
  storageFactory?: (env: Env) => StorageProvider;
  config?: AppConfig;
  t3Fetch?: typeof fetch;
  mailer?: Mailer;
  nostrProfileFetcher?: NostrProfileFetcher;
}

export function createApp(options?: CreateAppOptions): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use("*", requestContext(options));
  registerSecurityHeaders(app);
  registerPublicRoutes(app);
  registerApiRoutes(app);
  registerMachineRoutes(app);
  registerErrorHandlers(app);
  return app;
}

const app = createApp();

export { runScheduledFeedbackCleanup } from "./routes/feedback";

/** Frequent cron: reconciles work queues and active runs, so a stale run state cannot strand a queue for long. */
export const WORK_QUEUE_CRON = "*/5 * * * *";

export async function scheduled(
  controller: ScheduledController,
  env: Env,
  ctx: ExecutionContext,
): Promise<void> {
  const now = controller.scheduledTime ? new Date(controller.scheduledTime) : undefined;
  const reconciliation = Promise.all([runScheduledWorkQueues(env), runScheduledActiveRunReconciliation(env)]);
  const cleanupPromise = controller.cron === WORK_QUEUE_CRON
    ? reconciliation
    : Promise.all([runScheduledFeedbackCleanup(env, { now }), reconciliation]);
  ctx.waitUntil(cleanupPromise);
  await cleanupPromise;
}

// Durable Object classes must be exported from the Worker's main module.
export { RateLimiter } from "./rate-limiter-do";
export { RealtimeHub } from "./realtime-do";
export { LoginChallenge } from "./login-challenge-do";

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>;
