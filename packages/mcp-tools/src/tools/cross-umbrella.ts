/**
 * Cross-umbrella dependency warnings and blockedBy enrichment for MCP task tools (#BIT-335).
 */
import {
  blockedTaskError,
  crossUmbrellaDependsWarning,
  dependencyBlockerLabel,
  findBlockingTasks,
  type OperationOptions,
  type StorageProvider,
  type Task,
  withTaskCodes,
} from "@bitig/core";
import type { RegisterBitigToolsOptions } from "../options";
import { formatSuccessResult, type McpToolResult } from "../errors";

interface CrossUmbrellaContext {
  readonly storage: StorageProvider;
  readonly options: RegisterBitigToolsOptions | undefined;
}

function labelOf(task: Task & { code?: string }): string {
  return task.code ?? task.id;
}

/** Codes of unfinished deps plus finished cross-umbrella deps not yet in this branch. */
export async function blockedByLabels(
  context: CrossUmbrellaContext,
  task: Task,
  opts: OperationOptions,
): Promise<string[] | undefined> {
  const unfinished = (await findBlockingTasks(context.storage, task, opts)).map((t) => t.code ?? t.id);
  const cross = context.options?.resolveCrossUmbrellaBlocks
    ? await context.options.resolveCrossUmbrellaBlocks(task, opts)
    : [];
  const labels = [...unfinished, ...cross.map((block) => dependencyBlockerLabel(block.code, block.reason))];
  return labels.length > 0 ? labels : undefined;
}

async function storageOnlyWarning(
  context: CrossUmbrellaContext,
  dependent: Pick<Task, "parentId">,
  dependency: Task,
  opts: OperationOptions,
): Promise<string | undefined> {
  if (!dependent.parentId || !dependency.parentId || dependency.parentId === dependent.parentId) return undefined;
  const [dependentUmbrella, dependencyUmbrella] = await Promise.all([
    context.storage.getTask(dependent.parentId, opts),
    context.storage.getTask(dependency.parentId, opts),
  ]);
  if (!dependentUmbrella || !dependencyUmbrella) return undefined;
  const projects = await context.storage.getProjects(opts);
  const coded = withTaskCodes([dependency, dependencyUmbrella, dependentUmbrella], projects);
  return crossUmbrellaDependsWarning({
    dependencyCode: labelOf(coded[0] ?? dependency),
    dependencyUmbrellaCode: labelOf(coded[1] ?? dependencyUmbrella),
    dependentUmbrellaCode: labelOf(coded[2] ?? dependentUmbrella),
  });
}

/** Warning messages when `dependsOn` crosses umbrellas with separate branches. */
async function crossUmbrellaWarnings(
  context: CrossUmbrellaContext,
  dependent: Pick<Task, "id" | "parentId">,
  dependsOn: readonly string[],
  opts: OperationOptions,
): Promise<string[]> {
  if (dependsOn.length === 0 || !dependent.parentId) return [];
  if (context.options?.detectCrossUmbrellaDepends) {
    const detected = await context.options.detectCrossUmbrellaDepends(dependent, dependsOn, opts);
    return detected.map((item) => item.message);
  }
  const warnings: string[] = [];
  for (const dependencyId of dependsOn) {
    const dependency = await context.storage.getTask(dependencyId, opts);
    if (!dependency) continue;
    const warning = await storageOnlyWarning(context, dependent, dependency, opts);
    if (warning) warnings.push(warning);
  }
  return warnings;
}

interface TaskResultWithWarningsInput {
  readonly context: CrossUmbrellaContext;
  readonly task: Pick<Task, "id" | "parentId">;
  readonly dependsOn: readonly string[];
  readonly opts: OperationOptions;
  readonly payload: unknown;
}

/** Success payload with optional `warnings` when dependsOn crosses umbrellas. */
export async function formatTaskResultWithWarnings(input: TaskResultWithWarningsInput): Promise<McpToolResult> {
  const warnings = await crossUmbrellaWarnings(input.context, input.task, input.dependsOn, input.opts);
  if (warnings.length === 0) return formatSuccessResult(input.payload);
  return formatSuccessResult({ ...(input.payload as object), warnings });
}

interface CrossUmbrellaGateInput {
  readonly context: CrossUmbrellaContext;
  readonly task: Pick<Task, "id" | "parentId" | "dependsOn">;
  readonly status: Task["status"];
  readonly tool: string;
  readonly opts: OperationOptions;
}

/** Refuses in_progress/done while a finished cross-umbrella dependency is not in this branch. */
export async function assertCrossUmbrellaUnblocked(input: CrossUmbrellaGateInput): Promise<void> {
  if (input.status !== "in_progress" && input.status !== "done") return;
  const cross = input.context.options?.resolveCrossUmbrellaBlocks
    ? await input.context.options.resolveCrossUmbrellaBlocks(input.task, input.opts)
    : [];
  if (cross.length === 0) return;
  throw blockedTaskError(
    input.tool,
    cross.map((block) => dependencyBlockerLabel(block.code, block.reason)),
    input.status,
  );
}
