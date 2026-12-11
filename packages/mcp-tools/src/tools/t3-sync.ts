/**
 * MCP tools for syncing an umbrella branch from base (#BIT-335).
 */
import {
  NotFoundError,
  ReportUmbrellaBaseSyncInputSchema,
  resolveTaskRef,
  UmbrellaSyncStrategySchema,
  ValidationError,
} from "@bitig/core";
import { z } from "zod";
import { formatSuccessResult } from "../errors";
import { runTool, type ToolContext } from "./context";
import { TASK_REF } from "./schemas";

function registerSyncUmbrellaFromBase({ server, storage, options }: ToolContext): void {
  server.registerTool(
    "sync_umbrella_from_base",
    {
      description:
        "Ask an umbrella task's active T3 session to merge or rebase the repository base branch (default master) into its integration branch/worktree. Conflicts must be reported via report_umbrella_base_sync (status conflict); Bitig sets needsHuman and never auto-resolves them. The umbrella must have reported clean git metadata (branch, worktreePath, dirty: false).",
      inputSchema: {
        parentTaskId: TASK_REF.describe("Umbrella task ID or ticket code whose branch should sync from base"),
        strategy: UmbrellaSyncStrategySchema.optional().describe("merge (default) or rebase"),
        baseRef: z.string().trim().min(1).max(256).optional().describe("Base branch name, default master"),
      },
    },
    (args, extra) =>
      runTool(async () => {
        const parentTaskId = await resolveTaskRef(storage, args.parentTaskId, { signal: extra.signal });
        if (!(await storage.getTask(parentTaskId, { signal: extra.signal }))) {
          throw new NotFoundError("task", args.parentTaskId);
        }
        if (!options?.syncUmbrellaFromBase) {
          throw new ValidationError("sync_umbrella_from_base", [
            {
              code: "custom",
              path: ["t3Connection"],
              message: "T3 umbrella base sync is not configured on this server",
              input: args.parentTaskId,
            },
          ]);
        }
        const result = await options.syncUmbrellaFromBase(
          {
            parentTaskId,
            strategy: args.strategy ?? "merge",
            baseRef: args.baseRef ?? "master",
          },
          extra.signal,
        );
        return formatSuccessResult(result);
      }),
  );
}

function registerReportUmbrellaBaseSync({ server, storage, options }: ToolContext): void {
  server.registerTool(
    "report_umbrella_base_sync",
    {
      description:
        "Record the outcome of syncing an umbrella branch from base. On status ok, stores syncedFromBaseAt/syncedFromBaseSha (and optional headSha). On status conflict, sets needsHuman on the umbrella with the conflict files and does not auto-resolve.",
      inputSchema: {
        parentTaskId: TASK_REF.describe("Umbrella task ID or ticket code that was synced"),
        status: ReportUmbrellaBaseSyncInputSchema.shape.status,
        baseRef: ReportUmbrellaBaseSyncInputSchema.shape.baseRef,
        strategy: ReportUmbrellaBaseSyncInputSchema.shape.strategy,
        runId: ReportUmbrellaBaseSyncInputSchema.shape.runId,
        threadId: ReportUmbrellaBaseSyncInputSchema.shape.threadId,
        syncedSha: ReportUmbrellaBaseSyncInputSchema.shape.syncedSha.describe(
          "Tip of base that was merged/rebased in; required when status is ok",
        ),
        headSha: ReportUmbrellaBaseSyncInputSchema.shape.headSha,
        conflictFiles: ReportUmbrellaBaseSyncInputSchema.shape.conflictFiles,
      },
    },
    (args, extra) =>
      runTool(async () => {
        const parentTaskId = await resolveTaskRef(storage, args.parentTaskId, { signal: extra.signal });
        if (!(await storage.getTask(parentTaskId, { signal: extra.signal }))) {
          throw new NotFoundError("task", args.parentTaskId);
        }
        if (!options?.reportUmbrellaBaseSync) {
          throw new ValidationError("report_umbrella_base_sync", [
            {
              code: "custom",
              path: ["t3Connection"],
              message: "T3 umbrella base sync reporting is not configured on this server",
              input: args.parentTaskId,
            },
          ]);
        }
        const result = await options.reportUmbrellaBaseSync({ ...args, parentTaskId }, extra.signal);
        return formatSuccessResult(result);
      }),
  );
}

export function registerUmbrellaSyncTools(context: ToolContext): void {
  registerSyncUmbrellaFromBase(context);
  registerReportUmbrellaBaseSync(context);
}
