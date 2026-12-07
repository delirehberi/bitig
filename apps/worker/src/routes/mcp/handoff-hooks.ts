import { submitTaskHandoff } from "../../task-handoffs";
import { requireRole, type McpRequest, type ToolHooks } from "./context";

export function handoffHooks({ c, t3Deps }: McpRequest): Pick<ToolHooks, "handoffTask" | "getTaskHandoffs"> {
  return {
    handoffTask: (input, signal) => {
      requireRole(c, "editor", "to hand off a task");
      return submitTaskHandoff(t3Deps, input, { run: c.get("agentRun"), signal, curationQueue: c.env.MEMORY_QUEUE });
    },
    ...(c.get("customStorageFactory") ? {} : { getTaskHandoffs: (taskId) => t3Deps.store.handoffs.list(taskId) }),
  };
}
