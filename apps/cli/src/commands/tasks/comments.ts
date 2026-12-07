import { resolveTaskRef, type StorageProvider } from "@bitig/core";
import type { Command } from "commander";
import { readFromEditor, readStdin } from "../../io/input";
import { formatOutput } from "../../io/output";
import { formatComments } from "./helpers";

async function resolveCommentBody(text: string | undefined, edit: boolean | undefined): Promise<string> {
  if (text === "-") return readStdin();
  const base = text ?? "";
  if (edit === true || text === undefined) {
    return readFromEditor(base);
  }
  return base;
}

function registerCommentAddCommand(comment: Command, getStorage: () => Promise<StorageProvider>): void {
  comment
    .command("add <taskId> [text]")
    .description("Add a Markdown comment (use '-' for stdin, or --edit)")
    .option("-e, --edit", "Open editor to compose the comment")
    .option("--author <name>", "Name to show as the comment's author")
    .option("--agent", "Mark the comment as written by an agent rather than a person")
    .option("--json", "Output JSON")
    .action(
      async (
        taskRef: string,
        text: string | undefined,
        options: { edit?: boolean; author?: string; agent?: boolean; json?: boolean },
      ) => {
        const body = await resolveCommentBody(text, options.edit);
        const storage = await getStorage();
        const added = await storage.addComment({
          taskId: await resolveTaskRef(storage, taskRef),
          body,
          authorType: options.agent === true ? "agent" : "human",
          author: options.author,
        });
        const output = formatOutput(
          added,
          () => added.id,
          () => `Added comment ${added.id} to ${taskRef}`,
          options,
        );
        console.log(output);
      },
    );
}

export function registerTaskCommentCommands(tasks: Command, getStorage: () => Promise<StorageProvider>): void {
  // comment: notes on a task, oldest first. Agents keep context here; people answer questions here.
  const comment = tasks.command("comment").description("Comment on a task");

  comment
    .command("list <taskId>")
    .description("List a task's comments, oldest first")
    .option("--json", "Output JSON")
    .action(async (taskRef: string, options: { json?: boolean }) => {
      const storage = await getStorage();
      const comments = await storage.getComments(await resolveTaskRef(storage, taskRef));
      const output = formatOutput(
        comments,
        () =>
          comments
            .map((c) => `${c.id}\t${c.createdAt}\t${c.authorType}\t${c.author ?? ""}\t${JSON.stringify(c.body)}`)
            .join("\n"),
        () => formatComments(comments),
        options,
      );
      if (output !== "") console.log(output);
    });

  registerCommentAddCommand(comment, getStorage);

  comment
    .command("delete <commentId>")
    .description("Permanently delete a comment by its ID")
    .option("--json", "Output JSON")
    .action(async (id: string, options: { json?: boolean }) => {
      const storage = await getStorage();
      await storage.deleteComment(id);
      const output = formatOutput({ deletedCommentId: id }, () => `Deleted comment ${id}`, undefined, options);
      console.log(output);
    });
}
