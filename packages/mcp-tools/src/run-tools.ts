/** Tools that add to a task run's timeline (#BIT-285). */
import {
  RequestApprovalInputSchema,
  ReportChecksInputSchema,
  type RequestApprovalInput,
  type ReportChecksInput,
  type RunMilestone,
  type RunMilestoneDetail,
} from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import { formatErrorResult, formatSuccessResult } from "./errors";

export type RecordRunMilestones = (taskId: string, details: readonly RunMilestoneDetail[]) => Promise<void>;
export type ReportChecks = (input: ReportChecksInput, signal: AbortSignal) => Promise<RunMilestone>;

export interface RequestedApproval {
  readonly approvalId: string;
  readonly status: "pending";
  readonly milestone: RunMilestone;
  /** What the agent does next: end its turn and wait. */
  readonly instruction: string;
}
export type RequestApproval = (input: RequestApprovalInput, signal: AbortSignal) => Promise<RequestedApproval>;

export interface RunToolsContext {
  readonly server: McpServer;
  readonly taskRef: z.ZodString;
  readonly reportChecks: ReportChecks | undefined;
  readonly requestApproval: RequestApproval | undefined;
}

export function registerRunTools({ server, taskRef, reportChecks, requestApproval }: RunToolsContext): void {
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

  server.registerTool(
    "request_approval",
    {
      description:
        "Ask a person to approve a risky action before you take it, when the run prompt lists an approval gate for it (deleting files, changing a person-written plan, adding dependencies or migrations, running commands outside the project's known checks). The task then needs a human and the run waits. After calling it, end your turn without taking the action or anything that depends on it, and do not poll: Bitig sends the answer into this thread. On approval take exactly the approved action; on rejection change course.",
      inputSchema: {
        task: taskRef,
        gate: RequestApprovalInputSchema.shape.gate.describe("The approval gate the action falls under"),
        action: RequestApprovalInputSchema.shape.action.describe(
          "Exactly what you will do, e.g. 'Delete apps/web/src/hooks/useStickToBottom.ts and its test'",
        ),
        reason: RequestApprovalInputSchema.shape.reason.describe("Why the action is needed"),
      },
    },
    async (args, extra) => {
      try {
        if (!requestApproval) throw new Error("Approval requests are not configured on this server");
        const input = RequestApprovalInputSchema.parse(args);
        return formatSuccessResult(await requestApproval(input, extra.signal));
      } catch (err) {
        return formatErrorResult(err);
      }
    },
  );
}
