import { HandoffPacketSchema, type HandoffPacket, type TaskHandoff } from "@bitig/core";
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
        "Save a role run's handoff packet and uncurated learnings to task history. Suggested next role must be allowed by the current role. Does not complete the task or start the next role: a person must confirm it in task details. Save your checkpoint and Git metadata before handing off, then end your turn.",
      inputSchema: { taskId: z.string().min(1), packet: HandoffPacketSchema },
    },
    async (input, extra) => {
      try {
        return formatSuccessResult({
          handoff: await handoffTask(input, extra.signal),
          awaitingHumanConfirmation: input.packet.suggested_next_role !== null,
        });
      } catch (error) {
        return formatErrorResult(error);
      }
    },
  );
}
