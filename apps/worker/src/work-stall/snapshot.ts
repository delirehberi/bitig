import {
  type AgentRun,
  type T3ProjectMapping,
  type StallQueue,
  type WorkQueueEntry,
  type WorkStall,
  type WorkStallSnapshot,
} from "@bitig/core";
import { D1Storage, D1WorkQueueStore } from "@bitig/storage-d1";
import type { AppConfig } from "../config";
import type { T3ServiceDeps } from "../t3/service/deps";
import { HOST_CAP_REASON_PREFIX, SIGN_IN_EXPIRED_REASON, type WorkQueueContext } from "../work-queue/dispatcher";
import { ALL_PROVIDERS_AT_LIMIT_PREFIX } from "../work-queue/provider-wait";

const MINUTE_MS = 60_000;

type WorkStallThresholds = Pick<WorkStallSnapshot, "graceMs" | "queueIdleMs">;

export interface WorkStallDeps extends WorkQueueContext {
  readonly t3: Pick<T3ServiceDeps, "store" | "now" | "publishRealtime">;
  readonly thresholds: WorkStallThresholds;
}

export function workStallThresholds(
  config: Pick<AppConfig, "STALLED_GRACE_MINUTES" | "STALLED_QUEUE_MINUTES">,
): WorkStallThresholds {
  return {
    graceMs: config.STALLED_GRACE_MINUTES * MINUTE_MS,
    queueIdleMs: config.STALLED_QUEUE_MINUTES * MINUTE_MS,
  };
}

const SLOT_HOLDING_STATES: ReadonlySet<AgentRun["state"]> = new Set<AgentRun["state"]>([
  "working",
  "waiting_for_approval",
]);

/** Hosts whose run slots are held by runs that are alive, so a slot will come free. */
function busyHostIds(runs: readonly AgentRun[]): ReadonlySet<string | undefined> {
  return new Set(runs.filter((run) => SLOT_HOLDING_STATES.has(run.state) && !run.silentSince).map((run) => run.hostId));
}

/** Whether the entry waits for a provider reset whose time is known, or for a host slot that will come free. */
function isHeld(entry: WorkQueueEntry, isHostBusy: boolean): boolean {
  const reason = entry.waitingReason ?? "";
  return (
    reason.startsWith(`${ALL_PROVIDERS_AT_LIMIT_PREFIX} until`) ||
    (isHostBusy && reason.startsWith(HOST_CAP_REASON_PREFIX))
  );
}

function heldEntryIds(
  queues: readonly StallQueue[],
  runs: readonly AgentRun[],
  mappings: readonly T3ProjectMapping[],
): ReadonlySet<string> {
  const busy = busyHostIds(runs);
  const hostByProjectId = new Map(mappings.map((mapping) => [mapping.projectId, mapping.hostId]));
  const held = queues.flatMap(({ entries }) =>
    entries.filter((entry) => isHeld(entry, busy.has(hostByProjectId.get(entry.lane)))),
  );
  return new Set(held.map((entry) => entry.id));
}

function signedOutQueueIds(queues: readonly StallQueue[]): ReadonlySet<string> {
  const signedOut = queues.filter(
    ({ queue, entries }) =>
      queue.state === "paused" && entries.some((entry) => entry.waitingReason === SIGN_IN_EXPIRED_REASON),
  );
  return new Set(signedOut.map(({ queue }) => queue.id));
}

async function loadOpenQueues({ db, orgId }: WorkQueueContext): Promise<StallQueue[]> {
  const store = new D1WorkQueueStore(db, orgId);
  const queues = await store.listQueues({ openOnly: true });
  return Promise.all(queues.map(async (queue) => ({ queue, entries: await store.listEntries(queue.id) })));
}

/** Reads what stall detection looks at, from D1 only. Archived projects have no work that could stall. */
export async function loadWorkStallSnapshot(
  deps: WorkStallDeps,
  openStalls: readonly WorkStall[],
  now: number,
): Promise<WorkStallSnapshot> {
  const { store } = deps.t3;
  // A request's storage may show its caller only some projects, which would clear the stalls of the others.
  const storage = new D1Storage({ db: deps.db, orgId: deps.orgId });
  const [allTasks, allProjects, runs, runChildren, mappings, connections, queues] = await Promise.all([
    storage.getTasks(),
    storage.getProjects(),
    store.listAgentRuns(),
    store.listAllAgentRunChildren(),
    store.listProjectMappings(),
    store.listConnections(),
    loadOpenQueues(deps),
  ]);
  const projects = allProjects.filter((project) => !project.archived);
  const projectIds = new Set(projects.map((project) => project.id));
  const hostIds = new Set(connections.map((connection) => connection.id));
  const hosted = mappings.filter(({ hostId }) => (hostId ? hostIds.has(hostId) : hostIds.size > 0));
  return {
    now,
    ...deps.thresholds,
    tasks: allTasks.filter((task) => projectIds.has(task.projectId)),
    projects,
    runs,
    runChildren,
    queues,
    openStalls,
    hostedProjectIds: new Set(hosted.map((mapping) => mapping.projectId)),
    heldEntryIds: heldEntryIds(queues, runs, mappings),
    signedOutQueueIds: signedOutQueueIds(queues),
  };
}
