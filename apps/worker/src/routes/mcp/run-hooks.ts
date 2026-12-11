import { requestRunApproval } from "../../t3/approvals";
import { recordRunMilestones, reportRunChecks } from "../../t3/run-milestones";
import {
  detectCrossUmbrellaDepends,
  launchTaskInT3,
  reportChildMerge,
  reportUmbrellaBaseSync,
  resolveCrossUmbrellaBlocks,
  startReadyChildrenInT3,
  syncUmbrellaFromBase,
} from "../../t3/service";
import { requireRole, type McpRequest, type ToolHooks } from "./context";
import { reportAndFlagGitMetadata } from "./git-metadata";

type ReportHooks = Pick<
  ToolHooks,
  | "reportT3GitMetadata"
  | "reportChildMerge"
  | "recordRunMilestones"
  | "reportChecks"
  | "requestApproval"
  | "syncUmbrellaFromBase"
  | "reportUmbrellaBaseSync"
  | "resolveCrossUmbrellaBlocks"
  | "detectCrossUmbrellaDepends"
>;

export function reportHooks(request: McpRequest): ReportHooks {
  const { c, t3Deps, actor } = request;
  return {
    reportT3GitMetadata: (input, signal) => {
      requireRole(c, "editor", "to report Git metadata");
      return reportAndFlagGitMetadata(request, input, signal);
    },
    reportChildMerge: (input, signal) => {
      requireRole(c, "editor", "to report a child merge");
      return reportChildMerge(t3Deps, input, signal);
    },
    syncUmbrellaFromBase: (input, signal) => {
      requireRole(c, "editor", "to sync an umbrella from base");
      return syncUmbrellaFromBase(t3Deps, input, signal);
    },
    reportUmbrellaBaseSync: (input, signal) => {
      requireRole(c, "editor", "to report an umbrella base sync");
      return reportUmbrellaBaseSync(t3Deps, input, signal);
    },
    resolveCrossUmbrellaBlocks: (task, opts) => resolveCrossUmbrellaBlocks(t3Deps, task, opts),
    detectCrossUmbrellaDepends: (dependent, dependencyIds, opts) =>
      detectCrossUmbrellaDepends(t3Deps, dependent, dependencyIds, opts),
    recordRunMilestones: (taskId, details) => recordRunMilestones(t3Deps, taskId, details),
    reportChecks: (input, signal) => {
      requireRole(c, "editor", "to report check results");
      return reportRunChecks(t3Deps, input, signal);
    },
    requestApproval: (input, signal) => {
      requireRole(c, "editor", "to request approval");
      return requestRunApproval(t3Deps, input, { actor: actor(), signal });
    },
  };
}

export function launchHooks({ c, t3Deps }: McpRequest): Pick<ToolHooks, "startT3Thread" | "startReadyChildren"> {
  return {
    startT3Thread: (input) => {
      requireRole(c, "editor", "to start a run");
      return launchTaskInT3(t3Deps, {
        taskRef: input.taskId,
        workspaceStrategy: input.workspaceStrategy,
        providerInstanceId: input.providerInstanceId,
        model: input.model,
        options: input.options,
        level: input.level,
        actor: input.actor,
        parentTaskRef: input.parentTaskId,
      });
    },
    startReadyChildren: (input) => {
      requireRole(c, "editor", "to start child runs");
      return startReadyChildrenInT3(t3Deps, {
        parentTaskRef: input.parentTaskId,
        max: input.max,
        actor: input.actor ?? "mcp",
      });
    },
  };
}
