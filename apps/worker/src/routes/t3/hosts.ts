import { type Context, Hono } from "hono";
import type { AppEnv } from "../../index";
import {
  computeT3HostConnectionStatus,
  isActiveAgentRunState,
  NotFoundError,
  UpdateT3HostInputSchema,
  ValidationError,
} from "@bitig/core";
import {
  clearHostProviderHealth,
  createActiveT3McpClient,
  getT3ConnectionStatus,
  listOrgProviderHealth,
  listT3HostConnectionStatuses,
  listT3ModelCapabilities,
} from "../../t3/service";
import {
  buildServiceDeps,
  handleT3RouteError,
  HTTP_CONFLICT,
  HTTP_NO_CONTENT,
  jsonBody,
  readHostIdQuery,
  requireOrgOwner,
  t3Store,
} from "./shared";

function hostBindingError(path: string, message: string): ValidationError {
  return new ValidationError("t3Host", [{ code: "custom", path: [path], message }]);
}

/** The project of a task and the host its run is recorded on. */
async function taskExecutionTarget(c: Context<AppEnv>, taskId: string, projectId: string | undefined) {
  const task = await c.get("storage").getTask(taskId);
  if (!task) throw new NotFoundError("task", taskId);
  if (projectId && projectId !== task.projectId) throw new NotFoundError("project", projectId);
  const run = await t3Store(c).getAgentRunByTaskId(taskId);
  if (run && !run.hostId) {
    throw hostBindingError("hostId", "The run has no recorded host. Ask the organisation owner to repair its binding.");
  }
  return { projectId: task.projectId, hostId: run?.hostId };
}

/** The recorded host of the requested task or project, or the selected host when neither is given. */
async function executionHostId(c: Context<AppEnv>): Promise<string | undefined> {
  const selected = readHostIdQuery(c.req.query("hostId"));
  const taskId = c.req.query("taskId");
  const requestedProjectId = c.req.query("projectId");
  const target = taskId
    ? await taskExecutionTarget(c, taskId, requestedProjectId)
    : { projectId: requestedProjectId, hostId: undefined };
  if (!target.projectId) return target.hostId ?? selected;

  if (!(await c.get("storage").getProject(target.projectId))) throw new NotFoundError("project", target.projectId);
  const recorded = target.hostId ?? (await t3Store(c).getProjectMapping(target.projectId))?.hostId;
  if (!recorded) {
    throw hostBindingError("projectId", "This project has no recorded host. Ask the organisation owner to connect it.");
  }
  if (selected && selected !== recorded) throw new NotFoundError("t3_host", selected);
  return recorded;
}

async function disconnectHost(c: Context<AppEnv>, hostId?: string): Promise<Response> {
  requireOrgOwner(c);
  const store = t3Store(c);
  const existing = await store.getConnection(hostId);
  if (!existing) {
    if (hostId) throw new NotFoundError("t3_host", hostId);
    return c.body(null, HTTP_NO_CONTENT);
  }
  const [runs, threads] = await Promise.all([store.listAgentRuns(), store.listProjectThreads()]);
  const activeCount = [...runs, ...threads].filter(
    (session) =>
      (!session.hostId || session.hostId === existing.id) &&
      (isActiveAgentRunState(session.state) || session.state === "offline"),
  ).length;
  if (activeCount > 0) {
    return c.json(
      {
        error: "host_busy",
        message: `T3 host "${existing.id}" has ${String(activeCount)} active session(s). Stop them before disconnecting it.`,
      },
      HTTP_CONFLICT,
    );
  }
  await store.deleteConnection(existing.id);
  return c.body(null, HTTP_NO_CONTENT);
}

export const hostsRouter = new Hono<AppEnv>()
  .get("/hosts", async (c) => {
    const store = t3Store(c);
    const hosts = await listT3HostConnectionStatuses(store);
    return c.json({ hosts });
  })
  .get("/hosts/:hostId", async (c) => {
    const hostId = c.req.param("hostId");
    const store = t3Store(c);
    const connection = await store.getConnection(hostId);
    if (!connection) {
      throw new NotFoundError("t3_host", hostId);
    }
    return c.json(computeT3HostConnectionStatus(connection));
  })
  .patch("/hosts/:hostId", jsonBody(UpdateT3HostInputSchema), async (c) => {
    const hostId = c.req.param("hostId");
    requireOrgOwner(c);
    const patch = c.req.valid("json");
    const store = t3Store(c);
    const updated = await store.updateConnection(hostId, patch);
    if (!updated) {
      throw new NotFoundError("t3_host", hostId);
    }
    return c.json(computeT3HostConnectionStatus(updated));
  })
  .delete("/hosts/:hostId", async (c) => {
    return disconnectHost(c, c.req.param("hostId"));
  })
  .get("/connection", async (c) => {
    const store = t3Store(c);
    const hostId = await executionHostId(c);
    const status = await getT3ConnectionStatus(store, Date.now(), hostId);
    return c.json(status);
  })
  .delete("/connection", async (c) => {
    return disconnectHost(c, readHostIdQuery(c.req.query("hostId")));
  })
  .get("/projects", async (c) => {
    const store = t3Store(c);
    const hostId = readHostIdQuery(c.req.query("hostId"));
    try {
      const client = await createActiveT3McpClient({
        store,
        encryptionKey: c.get("config").T3_ENCRYPTION_KEY,
        hostId,
        fetchFn: c.get("t3Fetch"),
      });
      const projects = await client.listProjects();
      return c.json({ projects });
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  .get("/capabilities", async (c) => {
    const store = t3Store(c);
    const hostId = await executionHostId(c);
    try {
      const capabilities = await listT3ModelCapabilities(
        {
          store,
          encryptionKey: c.get("config").T3_ENCRYPTION_KEY,
          hostId,
          fetchFn: c.get("t3Fetch"),
        },
        caches.default,
      );
      return c.json({ capabilities });
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  })
  // Active provider health ledger per host (#BIT-301): readable by all org members, clearable by owners only.
  .get("/provider-health", async (c) => {
    const store = t3Store(c);
    const result = await listOrgProviderHealth(store, {
      hostId: readHostIdQuery(c.req.query("hostId")),
    });
    return c.json(result);
  })
  .delete("/hosts/:hostId/provider-health/:providerInstanceId", async (c) => {
    requireOrgOwner(c);
    const hostId = c.req.param("hostId");
    const providerInstanceId = c.req.param("providerInstanceId");
    const rawPool = c.req.query("pool")?.trim();
    const pool = rawPool !== undefined && rawPool.length > 0 ? rawPool : undefined;
    try {
      await clearHostProviderHealth(buildServiceDeps(c), { hostId, providerInstanceId, pool });
      return c.body(null, HTTP_NO_CONTENT);
    } catch (err) {
      return handleT3RouteError(err, c);
    }
  });
