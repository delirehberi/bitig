import {
  addChecklistItem,
  moveChecklistItem,
  removeChecklistItem,
  renameChecklistItem,
  resolveTaskRef,
  setChecklistItemDone,
  type ChecklistItem,
  type StorageProvider,
} from "@bitig/core";
import type { Command } from "commander";
import { formatOutput } from "../../io/output";
import { formatChecklist, parsePosition, progressLabel } from "./helpers";

async function editChecklist(
  getStorage: () => Promise<StorageProvider>,
  taskRef: string,
  options: { json?: boolean },
  edit: (checklist: readonly ChecklistItem[]) => ChecklistItem[],
): Promise<void> {
  const storage = await getStorage();
  const taskId = await resolveTaskRef(storage, taskRef);
  const task = await storage.getTask(taskId);
  if (task === null) {
    throw new Error(`Task ${taskRef} not found`);
  }
  const updated = await storage.updateTask(taskId, { checklist: edit(task.checklist ?? []) });
  const output = formatOutput(
    updated,
    () => formatChecklist(updated.checklist),
    () =>
      `Checklist of '${updated.title}' ${progressLabel(updated) || "(empty)"}\n${formatChecklist(updated.checklist)}`,
    options,
  );
  console.log(output);
}

function registerChecklistReorderCommands(item: Command, getStorage: () => Promise<StorageProvider>): void {
  item
    .command("rename <taskId> <position> <text>")
    .description("Change an item's text")
    .option("--json", "Output JSON")
    .action(async (taskId: string, position: string, text: string, options: { json?: boolean }) => {
      await editChecklist(getStorage, taskId, options, (list) =>
        renameChecklistItem(list, parsePosition(position), text),
      );
    });

  item
    .command("move <taskId> <from> <to>")
    .description("Move an item to another position")
    .option("--json", "Output JSON")
    .action(async (taskId: string, from: string, to: string, options: { json?: boolean }) => {
      await editChecklist(getStorage, taskId, options, (list) =>
        moveChecklistItem(list, parsePosition(from), parsePosition(to)),
      );
    });

  item
    .command("remove <taskId> <position>")
    .description("Remove an item")
    .option("--json", "Output JSON")
    .action(async (taskId: string, position: string, options: { json?: boolean }) => {
      await editChecklist(getStorage, taskId, options, (list) => removeChecklistItem(list, parsePosition(position)));
    });
}

export function registerTaskChecklistCommands(tasks: Command, getStorage: () => Promise<StorageProvider>): void {
  // item: checklist (subtask) editing. Positions are 1-based, as `tasks show` prints them.
  const item = tasks.command("item").description("Edit a task's checklist (subtasks)");

  item
    .command("add <taskId> <text>")
    .description("Add an unchecked item at the end")
    .option("--json", "Output JSON")
    .action(async (taskId: string, text: string, options: { json?: boolean }) => {
      await editChecklist(getStorage, taskId, options, (list) => addChecklistItem(list, text));
    });

  item
    .command("check <taskId> <position>")
    .description("Mark an item done")
    .option("--json", "Output JSON")
    .action(async (taskId: string, position: string, options: { json?: boolean }) => {
      await editChecklist(getStorage, taskId, options, (list) =>
        setChecklistItemDone(list, parsePosition(position), true),
      );
    });

  item
    .command("uncheck <taskId> <position>")
    .description("Mark an item not done")
    .option("--json", "Output JSON")
    .action(async (taskId: string, position: string, options: { json?: boolean }) => {
      await editChecklist(getStorage, taskId, options, (list) =>
        setChecklistItemDone(list, parsePosition(position), false),
      );
    });

  registerChecklistReorderCommands(item, getStorage);
}
