import { Hono } from "hono";
import type { HierarchyMode, StorageMode, StorageProvider } from "@bitig/core";
import type { AppEnv } from "./app-env";
import { registerApiRoutes } from "./app/api-routes";
import { requestContext } from "./app/context";
import { registerErrorHandlers } from "./app/errors";
import { registerMachineRoutes } from "./app/machine-routes";
import { registerPublicRoutes } from "./app/public-routes";
import { registerSecurityHeaders } from "./app/security";
import {
  runScheduledActiveRunReconciliation,
  runScheduledSilentRunSweep,
  runScheduledUnfinishedTurnSweep,
  runScheduledWorkQueues,
} from "./background";
import type { AppConfig } from "./config";
import type { Mailer } from "./mailer";
import type { NostrProfileFetcher } from "./nostr-profile";
import { runScheduledNotificationCleanup } from "./notifications/cleanup";
import { handleCurationBatch } from "./project-memory/curation-queue";
import type { ProjectMemoryVectorBindings } from "./project-memory/vector-index";
import { runScheduledFeedbackCleanup } from "./routes/feedback";
import { runScheduledWorkStallSweep } from "./work-stall/scheduled";

export type { AppEnv } from "./app-env";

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
  projectMemoryVectors?: Pick<ProjectMemoryVectorBindings, "ai" | "index">;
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

export async function scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
  const now = controller.scheduledTime ? new Date(controller.scheduledTime) : undefined;
  const reconciliation = Promise.all([runScheduledWorkQueues(env), runScheduledActiveRunReconciliation(env)]);
  // The silent-run sweep runs on the frequent tick only, after reconciliation has brought run state up to date (BIT-393).
  const cleanupPromise =
    controller.cron === WORK_QUEUE_CRON
      ? reconciliation
          .then(() => Promise.all([runScheduledSilentRunSweep(env), runScheduledUnfinishedTurnSweep(env)]))
          // Stalls are judged last, on run states and needsHuman as the sweeps left them (#BIT-456).
          .then(() => runScheduledWorkStallSweep(env))
      : Promise.all([
          runScheduledFeedbackCleanup(env, { now }),
          runScheduledNotificationCleanup(env, now),
          reconciliation,
        ]);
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
  queue: (batch: MessageBatch, env: Env) => handleCurationBatch(batch, env),
} satisfies ExportedHandler<Env>;
