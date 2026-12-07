import {
  parseWorkQueuePrompt,
  type ProjectRunSettings,
  type WorkQueueItem,
  type WorkQueuePlan,
  type WorkQueueProjectRef,
} from "@bitig/core";
import type { T3ServiceDeps } from "../../t3/service";
import {
  parseWorkQueuePromptWithFallback,
  resolveWorkQueueRouterState,
  type WorkQueueFallbackParseResult,
} from "../parse-fallback";
import { ROUTABLE_CLASSIFICATIONS } from "./classifications";
import { itemCode, normalizeCode } from "./common";
import { buildPlan, loadLaneSettings, loadPlanContext, type PlanContext } from "./plan-context";
import { ROUTING_NOT_ATTEMPTED, routeUnprofiledTasks, type RouteTasksOptions } from "./routing";
import { buildLanes, buildRows, createLevelLoader } from "./rows";
import type { PlanWorkQueueInput, WorkQueuePlanView, WorkQueueServiceDeps } from "./types";

/** Parses explicit ticket codes with the core rules, so unknown keys and the item cap apply. */
export function parseExplicitCodes(
  codes: readonly string[],
  projects: readonly WorkQueueProjectRef[],
): WorkQueueFallbackParseResult {
  // A comma never forms a range, so each code stays a single item.
  const text = codes.map(normalizeCode).join(", ");
  return { ...parseWorkQueuePrompt(text, projects), fallback: "not_needed" };
}

async function parsePrompt(
  deps: WorkQueueServiceDeps,
  context: PlanContext,
  prompt: string,
  signal: AbortSignal | undefined,
): Promise<WorkQueueFallbackParseResult> {
  let record: Awaited<ReturnType<T3ServiceDeps["store"]["getAiRouterSettingsRecord"]>>;
  try {
    record = await deps.t3.store.getAiRouterSettingsRecord();
  } catch (error: unknown) {
    // The deterministic parser still answers; only the model fallback is lost.
    console.warn("reading AI router settings for the work queue parse failed", { error });
    record = undefined;
  }
  const router = await resolveWorkQueueRouterState(record, deps.t3.encryptionKey);
  return await parseWorkQueuePromptWithFallback({
    text: prompt,
    projects: context.projectRefs,
    router,
    fetchFn: deps.t3.fetchFn,
    signal,
  });
}

interface AssembleOptions {
  readonly route?: RouteTasksOptions | undefined;
}

/** Routes unprofiled tasks and re-plans when new profiles were saved. */
async function routeAndReplan(
  deps: WorkQueueServiceDeps,
  { context, items, settings, plan }: PlanState,
  route: RouteTasksOptions,
) {
  const unprofiled = plan.items.flatMap((entry) =>
    entry.task && ROUTABLE_CLASSIFICATIONS.has(entry.classification) && !context.profilesByTaskId.has(entry.task.id)
      ? [entry.task.id]
      : [],
  );
  const routing = await routeUnprofiledTasks(deps, unprofiled, route);
  if (routing.attempted === 0) return { routing, context, plan };
  // New router profiles carry `touches`, which change the waves.
  const profiles = await deps.t3.store.listTaskRunProfiles();
  const routed = { ...context, profilesByTaskId: new Map(profiles.map((profile) => [profile.taskId, profile])) };
  return { routing, context: routed, plan: buildPlan(routed, items, settings) };
}

interface PlanState {
  readonly context: PlanContext;
  readonly items: readonly WorkQueueItem[];
  readonly settings: ReadonlyMap<string, ProjectRunSettings | undefined>;
  readonly plan: WorkQueuePlan;
}

export async function assemblePlan(
  deps: WorkQueueServiceDeps,
  initialContext: PlanContext,
  parse: WorkQueueFallbackParseResult,
  options: AssembleOptions = {},
): Promise<WorkQueuePlanView> {
  const settings = await loadLaneSettings(deps, initialContext, parse.items);
  const initialPlan = buildPlan(initialContext, parse.items, settings);
  const { context, plan, routing } = options.route
    ? await routeAndReplan(
        deps,
        { context: initialContext, items: parse.items, settings, plan: initialPlan },
        options.route,
      )
    : { context: initialContext, plan: initialPlan, routing: ROUTING_NOT_ATTEMPTED };

  return {
    parse: {
      items: parse.items.map((item) => ({ code: itemCode(item), raw: item.raw })),
      unknownKeys: parse.unknownKeys,
      unparsed: parse.unparsed,
      warnings: parse.warnings,
      fallback: parse.fallback,
    },
    rows: await buildRows(plan, { context, settings, loadLevels: createLevelLoader(deps) }),
    lanes: buildLanes(context, plan),
    routing,
  };
}

/**
 * Builds the plan preview for a prompt. The only writes are AI router profiles
 * for tasks that had no profile (skipped when `input.route === false`).
 */
export async function planWorkQueuePrompt(
  deps: WorkQueueServiceDeps,
  input: PlanWorkQueueInput,
): Promise<WorkQueuePlanView> {
  const context = await loadPlanContext(deps);
  const parse = input.items
    ? parseExplicitCodes(input.items, context.projectRefs)
    : await parsePrompt(deps, context, input.prompt, input.signal);
  return await assemblePlan(deps, context, parse, {
    ...(input.route !== false
      ? { route: { actor: input.actor, cache: input.cache, signal: input.signal } }
      : {}),
  });
}
