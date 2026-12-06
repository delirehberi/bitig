/**
 * Run profile tools: run levels and AI router run profile suggestions.
 */
import { NotFoundError, ValidationError, resolveTaskRef, type OperationOptions } from "@bitig/core";
import { formatSuccessResult } from "../errors";
import { runTool, type ToolContext, type ToolExtra } from "./context";
import { TASK_REF } from "./schemas";

function registerListRunLevels({ server, getRunLevels }: ToolContext): void {
  server.registerTool(
    "list_run_levels",
    {
      description:
        "List the organisation's ordered run levels (key, label, description, order, and mapped model selection when configured) so agents can choose valid level keys for task runProfile and start_t3_thread.",
      annotations: { readOnlyHint: true },
      inputSchema: {},
    },
    () => runTool(async () => formatSuccessResult(await getRunLevels())),
  );
}

const suggestRunProfileInput = {
  taskId: TASK_REF.optional().describe("Task ID or ticket code, e.g. BIT-12"),
  id: TASK_REF.optional().describe("Alias for taskId"),
};

async function suggestRunProfile(
  context: ToolContext,
  args: { readonly taskId?: string | undefined; readonly id?: string | undefined },
  extra: ToolExtra,
) {
  const { storage, options } = context;
  const actor = context.actorFor(extra);
  const opts: OperationOptions = { signal: extra.signal, actor };
  const rawRef = args.taskId ?? args.id;
  if (!rawRef) {
    throw new ValidationError("suggest_run_profile", [
      { code: "custom", path: ["taskId"], message: "taskId is required", input: rawRef },
    ]);
  }
  const taskId = await resolveTaskRef(storage, rawRef, opts);
  if (!(await storage.getTask(taskId, opts))) throw new NotFoundError("task", rawRef);
  if (!options?.suggestTaskRunProfile) {
    const { profile, resolved, nextLevelUp } = await context.getRunProfileAndResolved(taskId);
    return formatSuccessResult({
      profile,
      resolved,
      suggestion: null,
      suggestionFailure: null,
      stored: false,
      routerEnabled: false,
      ...(nextLevelUp ? { nextLevelUp } : {}),
    });
  }
  return formatSuccessResult(await options.suggestTaskRunProfile({ taskId, actor, signal: extra.signal }));
}

function registerSuggestRunProfile(context: ToolContext): void {
  context.server.registerTool(
    "suggest_run_profile",
    {
      description:
        "Suggest a run profile (level, effort, touches, parallelSafe, reason, confidence) for a task using the organisation's configured AI router. Stores the suggestion with source 'router' when valid and never overwrites a 'manual' or 'agent' profile.",
      inputSchema: suggestRunProfileInput,
    },
    (args, extra) => runTool(() => suggestRunProfile(context, args, extra)),
  );
}

export function registerRunProfileTools(context: ToolContext): void {
  registerListRunLevels(context);
  registerSuggestRunProfile(context);
}
