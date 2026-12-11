/**
 * State and helpers shared by the per-domain MCP tool registrations.
 */
import {
  checkStatusChange,
  withTaskCodes,
  type OperationOptions,
  type RunLevel,
  type StorageProvider,
  type Task,
  type TaskRunProfile,
  type TaskWithCode,
} from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { RequestHandlerExtra } from "@modelcontextprotocol/sdk/shared/protocol.js";
import type { ServerNotification, ServerRequest } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";
import { resolveMcpActor, type McpExtraLike } from "../actor";
import { formatErrorResult, type McpToolResult } from "../errors";
import type { RegisterBitigToolsOptions } from "../options";
import { assertCrossUmbrellaUnblocked, blockedByLabels } from "./cross-umbrella";
import {
  assertValidRunLevelKey,
  getRunLevels,
  getRunProfileAndResolved,
  saveRunProfileForTask,
  type AgentRunProfileInput,
  type RunProfileAttribution,
  type RunProfileState,
} from "./run-profile-support";

export type { RunProfileState } from "./run-profile-support";

export type ToolExtra = Pick<RequestHandlerExtra<ServerRequest, ServerNotification>, "signal" | "requestInfo">;

/** The parsed arguments of a tool registered with the input shape `S`. */
export type ToolArgs<S extends z.ZodRawShape> = z.output<z.ZodObject<S>>;

/** A status change an agent asks for, checked by `assertAgentMayMove`. */
interface AgentMove {
  readonly id: string;
  readonly status: Task["status"];
  readonly context: string;
  /** The new dependency list when the same call replaces it; null clears it. */
  readonly dependsOn?: readonly string[] | null | undefined;
}

export interface ToolContext {
  readonly server: McpServer;
  readonly storage: StorageProvider;
  readonly options: RegisterBitigToolsOptions | undefined;
  /** The client name that attributes a tool call. */
  readonly actorFor: (extra: McpExtraLike) => string;
  readonly getRunLevels: () => Promise<readonly RunLevel[]>;
  readonly assertValidRunLevelKey: (levelKey: string | null | undefined, context: string) => Promise<void>;
  readonly getRunProfileAndResolved: (taskId: string) => Promise<RunProfileState>;
  readonly saveRunProfileForTask: (
    taskId: string,
    input: AgentRunProfileInput,
    attribution: RunProfileAttribution,
  ) => Promise<TaskRunProfile | null>;
  /**
   * The task with its ticket code (`code`), which callers can pass wherever a task ID is accepted,
   * and the codes of the unfinished tasks it waits on (`blockedBy`) when there are any.
   */
  readonly withCode: (task: Task, opts: OperationOptions) => Promise<TaskWithCode & { blockedBy?: string[] }>;
  /**
   * Refuses to start or complete a task a person has not approved yet, or one whose dependencies
   * are unfinished. Agents can neither approve nor override over MCP; an unknown ID falls through
   * so storage reports it as not found.
   */
  readonly assertAgentMayMove: (move: AgentMove, opts: OperationOptions) => Promise<void>;
}

/** Runs a tool body and turns any thrown error into an MCP error result. */
export async function runTool(body: () => Promise<McpToolResult>): Promise<McpToolResult> {
  try {
    return await body();
  } catch (err) {
    return formatErrorResult(err);
  }
}

/** The dependencies a launch is checked against: those of an umbrella's child session exclude the umbrella. */
async function dependenciesWithoutUmbrella(
  { storage, options }: Pick<ToolContext, "storage" | "options">,
  move: AgentMove,
  opts: OperationOptions,
): Promise<readonly string[] | null | undefined> {
  const parentTaskId = await options?.getUmbrellaParentTaskId?.(move.id);
  if (!parentTaskId) return move.dependsOn;
  const current = move.dependsOn === undefined ? (await storage.getTask(move.id, opts))?.dependsOn : move.dependsOn;
  if (!current) return move.dependsOn;
  return move.dependsOn !== undefined || current.includes(parentTaskId)
    ? current.filter((depId) => depId !== parentTaskId)
    : move.dependsOn;
}

function taskForCrossUmbrellaBlocks(
  task: Task,
  dependsOn: readonly string[] | null | undefined,
): Pick<Task, "id" | "parentId" | "dependsOn"> {
  const nextDepends = dependsOn === undefined ? task.dependsOn : dependsOn === null ? undefined : [...dependsOn];
  return {
    id: task.id,
    ...(task.parentId !== undefined ? { parentId: task.parentId } : {}),
    ...(nextDepends !== undefined ? { dependsOn: nextDepends } : {}),
  };
}

export function createToolContext(
  server: McpServer,
  storage: StorageProvider,
  options: RegisterBitigToolsOptions | undefined,
): ToolContext {
  const deps = { storage, options };
  return {
    server,
    storage,
    options,
    actorFor: (extra) => resolveMcpActor(server, extra, options?.fallbackActor),
    getRunLevels: () => getRunLevels(deps),
    assertValidRunLevelKey: (levelKey, context) => assertValidRunLevelKey(deps, levelKey, context),
    getRunProfileAndResolved: (taskId) => getRunProfileAndResolved(deps, taskId),
    saveRunProfileForTask: (taskId, input, attribution) => saveRunProfileForTask(deps, taskId, input, attribution),
    withCode: async (task, opts) => {
      const project = await storage.getProject(task.projectId, opts);
      const coded = withTaskCodes([task], project === null ? [] : [project])[0] ?? task;
      const blockedBy = await blockedByLabels(deps, task, opts);
      return blockedBy ? { ...coded, blockedBy } : coded;
    },
    assertAgentMayMove: async (move, opts) => {
      const dependsOn = await dependenciesWithoutUmbrella(deps, move, opts);
      await checkStatusChange({
        storage: storage,
        id: move.id,
        status: move.status,
        context: move.context,
        opts: { signal: opts.signal, requireApproval: true, dependsOn },
      });
      const task = await storage.getTask(move.id, opts);
      if (!task) return;
      await assertCrossUmbrellaUnblocked({
        context: deps,
        task: taskForCrossUmbrellaBlocks(task, dependsOn),
        status: move.status,
        tool: move.context,
        opts,
      });
    },
  };
}
