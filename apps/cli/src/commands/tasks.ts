/**
 * 'bitig tasks' subcommands.
 */
import type { StorageProvider } from "@bitig/core";
import type { Command } from "commander";
import { registerTaskChecklistCommands } from "./tasks/checklist";
import { registerTaskCommentCommands } from "./tasks/comments";
import { registerTaskReadCommands } from "./tasks/read";
import { registerTaskWriteCommands } from "./tasks/write";

export function registerTasksCommands(
  program: Command,
  getStorage: () => Promise<StorageProvider>,
  homedir: string,
): void {
  const tasks = program.command("tasks").description("Manage tasks");
  registerTaskReadCommands(tasks, getStorage, homedir);
  registerTaskWriteCommands(tasks, getStorage, homedir);
  registerTaskChecklistCommands(tasks, getStorage);
  registerTaskCommentCommands(tasks, getStorage);
}
