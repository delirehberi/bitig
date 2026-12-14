import type { Context } from "hono";
import { ACTIVE_AGENT_RUN_STATES, type RealtimeEvent, type StorageProvider, type Task } from "@bitig/core";
import type { AppEnv } from "./index";
import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import { parseConfig, type AppConfig } from "./config";
import { publishRealtimeEvent, withRealtimeBroadcast } from "./realtime";
import { createT3Fetch } from "./t3/client";
import { dispatchWorkQueues, hasWorkQueuesNeedingDispatch } from "./work-queue/dispatcher";
import { listT3RunsLive, settleIdleOrphanSiblings, type T3ServiceDeps } from "./t3/service";
import { createProjectBriefLoader } from "./project-memory/project-brief";
import { sweepSilentRuns } from "./t3/silent-runs";
import { sweepUnfinishedTurns } from "./t3/unfinished-turns";
import { deliverRunNotificationEmails } from "./background/run-notification-emails";

/**
 * Runs background work via `executionCtx.waitUntil` on Workers, or awaits it directly when no
 * execution context exists (e.g. `app.request` in tests).
 */
export async function runInBackground(c: Pick<Context<AppEnv>, "executionCtx">, work: Promise<unknown>): Promise<void> {
  let executionCtx: Context<AppEnv>["executionCtx"] | undefined;
  try {
    executionCtx = c.executionCtx;
  } catch {
    // Hono throws when the request has no execution context; fall back to awaiting the work.
    executionCtx = undefined;
  }
  if (executionCtx) {
    executionCtx.waitUntil(work);
    return;
  }
  await work;
}

/** Cron also reconciles live runs so a disconnected dashboard cannot strand a queue. */
export async function runScheduledWorkQueues(env: Env): Promise<void> {
  const config = parseConfig(env);
  if (!config.T3_ENCRYPTION_KEY) return;
  const hasTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'work_queues'",
  ).first();
  if (!hasTable) return;
  const organisations = await env.DB.prepare(
    "SELECT DISTINCT org_id FROM work_queues WHERE state IN ('active', 'paused', 'cancelled')",
  ).all<{ org_id: string }>();
  const fetchFn =
    config.T3_CF_ACCESS_CLIENT_ID && config.T3_CF_ACCESS_CLIENT_SECRET
      ? createT3Fetch(fetch, {
          clientId: config.T3_CF_ACCESS_CLIENT_ID,
          clientSecret: config.T3_CF_ACCESS_CLIENT_SECRET,
        })
      : fetch;
  for (const { org_id: orgId } of organisations.results) {
    const publishRealtime: (event: RealtimeEvent, previous?: Task) => Promise<void> = (event, previous) =>
      publishRealtimeEvent(env, event, orgId, { previous });
    const t3: T3ServiceDeps = {
      store: new T3D1Store(env.DB, orgId),
      storage: withRealtimeBroadcast(new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId }), publishRealtime),
      encryptionKey: config.T3_ENCRYPTION_KEY,
      projectBrief: createProjectBriefLoader(env),
      hierarchyMode: config.HIERARCHY_MODE,
      workQueue: { db: env.DB, orgId },
      dispatchingWorkQueue: true,
      fetchFn,
      publishRealtime,
    };
    try {
      await listT3RunsLive(t3);
      await dispatchWorkQueues({ db: env.DB, orgId, t3 });
    } catch (error) {
      console.error("scheduled work queue reconciliation failed", { orgId, error });
    }
  }
}

/** Organisations the active-run pass reconciles per cron tick; the ones untouched longest go first. */
const MAX_ACTIVE_RUN_ORGS_PER_TICK = 25;

/** Work-queue states that `runScheduledWorkQueues` already reconciles, so the active-run pass skips them. */
const WORK_QUEUE_RECONCILED_STATES = ["active", "paused", "cancelled"] as const;

/** Reconciles one organisation's live T3 runs. Injectable so tests can fail a single organisation. */
type ReconcileOrgRuns = (orgId: string, deps: T3ServiceDeps) => Promise<unknown>;

export interface ScheduledActiveRunOptions {
  readonly fetchFn?: typeof fetch | undefined;
  readonly reconcile?: ReconcileOrgRuns | undefined;
}

function sqlPlaceholders(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}

/**
 * Reconciles live T3 runs for organisations that have an active agent run but no open work queue,
 * so a thread that went idle or started waiting is noticed even when no browser tab is polling
 * (#BIT-251). Organisations with work queues are left to `runScheduledWorkQueues`. Each
 * organisation's failure is logged with its ID and does not stop the others.
 */
export async function runScheduledActiveRunReconciliation(
  env: Env,
  options: ScheduledActiveRunOptions = {},
): Promise<void> {
  const config = parseConfig(env);
  if (!config.T3_ENCRYPTION_KEY) return;
  const hasTable = await env.DB.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'work_queues'",
  ).first();
  if (!hasTable) return;
  const activeStates = ACTIVE_AGENT_RUN_STATES;
  const organisations = await env.DB.prepare(
    `SELECT p.org_id AS org_id
    FROM agent_runs r
    JOIN tasks t ON t.id = r.task_id
    JOIN projects p ON p.id = t.project_id
    WHERE r.state IN (${sqlPlaceholders(activeStates.length)})
      AND p.org_id NOT IN (SELECT org_id FROM work_queues WHERE state IN (${sqlPlaceholders(WORK_QUEUE_RECONCILED_STATES.length)}))
    GROUP BY p.org_id
    ORDER BY MIN(r.updated_at) ASC
    LIMIT ?`,
  )
    .bind(...activeStates, ...WORK_QUEUE_RECONCILED_STATES, MAX_ACTIVE_RUN_ORGS_PER_TICK)
    .all<{ org_id: string }>();
  if (organisations.results.length === 0) return;
  const fetchFn = options.fetchFn ?? resolveScheduledT3Fetch(config);
  const reconcile = options.reconcile ?? reconcileOrgLiveRuns;
  for (const { org_id: orgId } of organisations.results) {
    const publishRealtime: (event: RealtimeEvent, previous?: Task) => Promise<void> = (event, previous) =>
      publishRealtimeEvent(env, event, orgId, { previous });
    const t3: T3ServiceDeps = {
      store: new T3D1Store(env.DB, orgId),
      storage: withRealtimeBroadcast(new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId }), publishRealtime),
      encryptionKey: config.T3_ENCRYPTION_KEY,
      projectBrief: createProjectBriefLoader(env),
      hierarchyMode: config.HIERARCHY_MODE,
      // These organisations have no open work queue, so a run change has nothing to dispatch.
      dispatchingWorkQueue: true,
      fetchFn,
      publishRealtime,
    };
    try {
      await reconcile(orgId, t3);
    } catch (error) {
      console.error("scheduled active run reconciliation failed", { orgId, error });
    }
  }
}

/** Lists live runs for one organisation; a host that fails is logged with its organisation, not thrown. */
async function reconcileOrgLiveRuns(orgId: string, deps: T3ServiceDeps): Promise<void> {
  const result = await listT3RunsLive(deps);
  for (const hostError of result.hostErrors ?? []) {
    console.error("scheduled active run reconciliation host failed", {
      orgId,
      hostId: hostError.hostId,
      message: hostError.message,
    });
  }
  // Orphan siblings are settled only here, on cron, while their tracked run is still active (#BIT-439).
  await settleIdleOrphanSiblings(deps);
}

/** Organisations the silent-run sweep checks per cron tick (BIT-393). */
const MAX_SILENT_SWEEP_ORGS_PER_TICK = 25;

/**
 * Checks working runs for silence in every organisation that has one (BIT-393). It runs on each cron
 * tick whether or not a browser tab is open. An organisation's failure is logged and does not stop
 * the others.
 */
export async function runScheduledSilentRunSweep(
  env: Env,
  options: { readonly fetchFn?: typeof fetch | undefined } = {},
): Promise<void> {
  const config = parseConfig(env);
  if (!config.T3_ENCRYPTION_KEY) {
    await deliverRunNotificationEmails(env);
    return;
  }
  const organisations = await env.DB.prepare(
    `SELECT p.org_id AS org_id
    FROM agent_runs r
    JOIN tasks t ON t.id = r.task_id
    JOIN projects p ON p.id = t.project_id
    WHERE r.state = 'working'
    GROUP BY p.org_id
    ORDER BY MIN(r.updated_at) ASC
    LIMIT ?`,
  )
    .bind(MAX_SILENT_SWEEP_ORGS_PER_TICK)
    .all<{ org_id: string }>();
  const fetchFn = options.fetchFn ?? resolveScheduledT3Fetch(config);
  for (const { org_id: orgId } of organisations.results) {
    const publish = (event: RealtimeEvent) => publishRealtimeEvent(env, event, orgId);
    try {
      await sweepSilentRuns({
        store: new T3D1Store(env.DB, orgId),
        encryptionKey: config.T3_ENCRYPTION_KEY,
        fetchFn,
        publish,
        now: Date.now(),
      });
    } catch (error) {
      console.error("scheduled silent run sweep failed", { orgId, error });
    }
  }
  await deliverRunNotificationEmails(env);
}

/** Organisations with unfinished tasks whose latest run ended, so the cron can nudge without a browser poll. */
export async function runScheduledUnfinishedTurnSweep(
  env: Env,
  options: { readonly fetchFn?: typeof fetch | undefined } = {},
): Promise<void> {
  const config = parseConfig(env);
  if (!config.T3_ENCRYPTION_KEY) return;
  const organisations = await env.DB.prepare(
    `SELECT p.org_id AS org_id
    FROM agent_runs r
    JOIN tasks t ON t.id = r.task_id
    JOIN projects p ON p.id = t.project_id
    WHERE r.state = 'finished' AND r.pause_requested = 0
      AND t.status = 'in_progress' AND t.needs_human IS NULL
    GROUP BY p.org_id
    ORDER BY MIN(r.updated_at) ASC
    LIMIT ?`,
  )
    .bind(MAX_SILENT_SWEEP_ORGS_PER_TICK)
    .all<{ org_id: string }>();
  const fetchFn = options.fetchFn ?? resolveScheduledT3Fetch(config);
  for (const { org_id: orgId } of organisations.results) {
    const publishRealtime = (event: RealtimeEvent) => publishRealtimeEvent(env, event, orgId);
    try {
      await sweepUnfinishedTurns({
        store: new T3D1Store(env.DB, orgId),
        storage: withRealtimeBroadcast(new D1Storage({ db: env.DB, bucket: env.ATTACHMENTS, orgId }), publishRealtime),
        encryptionKey: config.T3_ENCRYPTION_KEY,
        fetchFn,
        publishRealtime,
      });
    } catch (error) {
      console.error("scheduled unfinished turn sweep failed", { orgId, error });
    }
  }
}

export function resolveScheduledT3Fetch(config: AppConfig): typeof fetch {
  return config.T3_CF_ACCESS_CLIENT_ID && config.T3_CF_ACCESS_CLIENT_SECRET
    ? createT3Fetch(fetch, { clientId: config.T3_CF_ACCESS_CLIENT_ID, clientSecret: config.T3_CF_ACCESS_CLIENT_SECRET })
    : fetch;
}

const READ_ONLY_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);
const HTTP_ERROR_STATUS_MIN = 400;

/** Mutating, successful API or MCP requests may unblock queue items (approvals, merges, resumes). */
export function shouldDispatchWorkQueuesAfter(method: string, path: string, status: number): boolean {
  if (READ_ONLY_METHODS.has(method) || status >= HTTP_ERROR_STATUS_MIN) return false;
  return path.startsWith("/api/") || path === "/mcp";
}

export interface RequestWorkQueueDispatchInput {
  readonly orgId: string | undefined;
  readonly config: Pick<AppConfig, "T3_ENCRYPTION_KEY" | "HIERARCHY_MODE">;
  readonly storage: StorageProvider;
  readonly t3Fetch: typeof fetch | undefined;
}

/**
 * Runs the dispatcher after a request. Only authenticated requests carry an organisation, so
 * anonymous traffic never triggers it, and the pre-check keeps idle organisations cheap.
 * Failures are logged: the request itself already succeeded.
 */
export async function dispatchRequestWorkQueues(env: Env, input: RequestWorkQueueDispatchInput): Promise<void> {
  const { orgId } = input;
  if (!orgId || !input.config.T3_ENCRYPTION_KEY) return;
  try {
    const table = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'work_queues'",
    ).first();
    if (!table) return;
    if (!(await hasWorkQueuesNeedingDispatch({ db: env.DB, orgId }))) return;
    await dispatchWorkQueues({
      db: env.DB,
      orgId,
      t3: {
        store: new T3D1Store(env.DB, orgId),
        storage: input.storage,
        encryptionKey: input.config.T3_ENCRYPTION_KEY,
        projectBrief: createProjectBriefLoader(env),
        hierarchyMode: input.config.HIERARCHY_MODE,
        fetchFn: input.t3Fetch,
        publishRealtime: (event) => publishRealtimeEvent(env, event, orgId),
      },
    });
  } catch (error: unknown) {
    console.error("work queue dispatch after a request failed", { orgId, error });
  }
}
