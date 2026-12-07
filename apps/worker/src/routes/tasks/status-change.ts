import { checkStatusChange, type OperationOptions } from "@bitig/core";
import type { Context } from "hono";
import type { AppEnv } from "../../index";
import { resolveEffectiveHierarchyMode } from "../../t3/service";
import { buildServiceDeps } from "../t3";
import { headerActor } from "../request";

/** Query flag a person sets, after confirming, to start or complete a task despite unfinished dependencies. */
const OVERRIDE_BLOCKED_PARAM = "overrideBlocked";

interface StatusChange {
  readonly id: string;
  readonly status: Parameters<typeof checkStatusChange>[0]["status"] | undefined;
  readonly context: string;
  readonly dependsOn?: readonly string[] | null | undefined;
}

/** In legacy hierarchy mode the umbrella parent is recorded as a dependency; it must not block its child. */
async function dependenciesWithoutLegacyParent(
  c: Context<AppEnv>,
  id: string,
  dependsOn: readonly string[] | null | undefined,
): Promise<readonly string[] | null | undefined> {
  const serviceDeps = buildServiceDeps(c);
  const run = await serviceDeps.store.getAgentRunByTaskId(id).catch(() => null);
  const parentTaskId = run?.parentTaskId;
  if (!parentTaskId || resolveEffectiveHierarchyMode(serviceDeps, run) !== "legacy") return dependsOn;
  const withoutParent = (ids: readonly string[]) => ids.filter((depId) => depId !== parentTaskId);
  if (dependsOn !== undefined) return dependsOn ? withoutParent(dependsOn) : dependsOn;
  const task = await c.get("storage").getTask(id);
  return task?.dependsOn?.includes(parentTaskId) ? withoutParent(task.dependsOn) : dependsOn;
}

/**
 * Options for a status change by a person: the actor header, and the blockers they overrode.
 * Without `?overrideBlocked=true` a blocked change is refused, so the dashboard can confirm first.
 */
export async function statusChangeOptions(
  c: Context<AppEnv>,
  { id, status, context, dependsOn }: StatusChange,
): Promise<OperationOptions> {
  const actor = headerActor(c);
  if (status === undefined) {
    return actor ? { actor } : {};
  }
  const overrideBlockedBy = await checkStatusChange({
    storage: c.get("storage"),
    id,
    status,
    context,
    opts: {
      overrideBlocked: c.req.query(OVERRIDE_BLOCKED_PARAM) === "true",
      dependsOn: await dependenciesWithoutLegacyParent(c, id, dependsOn),
    },
  });
  return {
    ...(actor ? { actor } : {}),
    ...(overrideBlockedBy.length > 0 ? { overrideBlockedBy } : {}),
  };
}
