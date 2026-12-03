/** Tools that add to a task run's timeline (#BIT-285). */
import {
  ReportChecksInputSchema,
  type ReportChecksInput,
  type RunMilestone,
  type RunMilestoneDetail,
} from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import { formatErrorResult, formatSuccessResult } from "./errors";

export type RecordRunMilestones = (taskId: string, details: readonly RunMilestoneDetail[]) => Promise<void>;
export type ReportChecks = (input: ReportChecksInput, signal: AbortSignal) => Promise<RunMilestone>;

export interface RunToolsContext {
  readonly server: McpServer;
  readonly taskRef: z.ZodString;
  readonly reportChecks: ReportChecks | undefined;
}

export function registerRunTools({ server, taskRef, reportChecks }: RunToolsContext): void {
  server.registerTool(
    "report_checks",
    {
      description:
        "Record the final result of a check command (e.g. 'make check', a test run) in the task's run timeline. Call it once per command with the result you end on, not after every attempt; reporting the same command again replaces its result. summary holds the counts, e.g. '640 passed'.",
      annotations: { idempotentHint: true },
      inputSchema: {
        task: taskRef,
        command: ReportChecksInputSchema.shape.command.describe("The command that was run, e.g. 'make check'"),
        status: ReportChecksInputSchema.shape.status,
        summary: ReportChecksInputSchema.shape.summary.describe("Counts or the main failure, e.g. '640 passed'"),
      },
    },
    async (args, extra) => {
      try {
        if (!reportChecks) throw new Error("Run timelines are not configured on this server");
        const input = ReportChecksInputSchema.parse(args);
        return formatSuccessResult({ milestone: await reportChecks(input, extra.signal) });
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );
}
