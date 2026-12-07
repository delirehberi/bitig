import { HandoffPacketSchema, handoffNextRoleSlug, type HandoffPacket, type TaskHandoff } from "@bitig/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { formatErrorResult, formatSuccessResult } from "./errors";

export type HandoffTask = (
  input: { taskId: string; packet: HandoffPacket },
  signal: AbortSignal,
) => Promise<TaskHandoff>;

export function registerHandoffTool(server: McpServer, handoffTask: HandoffTask): void {
  server.registerTool(
    "handoff_task",
    {
      description:
        "Save a role run's handoff packet and uncurated learnings to task history. Does not complete the task. A person confirms the next role in task details, and a suggestion the current role does not allow is rejected. With the organisation's automatic handoffs on, Bitig instead picks an allowed role and starts it after your turn ends, or sets needsHuman. Save your checkpoint and Git metadata before handing off, then end your turn.",
      inputSchema: { taskId: z.string().min(1), packet: HandoffPacketSchema },
    },
    async (input, extra) => {
      try {
        const handoff = await handoffTask(input, extra.signal);
        return formatSuccessResult({ handoff, nextRoleSlug: handoffNextRoleSlug(handoff) });
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );
}
