import type { T3ServiceDeps } from "./service";
import { DEFAULT_ORGANISATION_ID } from "@bitig/core";
import { listT3RunsLive } from "./service";

export async function listAndWatchT3Runs(deps: T3ServiceDeps, env: Env, orgId = DEFAULT_ORGANISATION_ID) {
  const result = await listT3RunsLive(deps);
  try {
    await env.REALTIME_HUB.get(env.REALTIME_HUB.idFromName(orgId)).watchRuns(result.runs, orgId);
  } catch (error) {
    console.error("T3 activity registration failed", { orgId, error });
  }
  return result;
}
