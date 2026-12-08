/**
 * Comment tools: list, add and delete task comments.
 */
import {
  CommentAuthorSchema,
  CommentAuthorTypeSchema,
  CommentBodySchema,
  IdSchema,
  resolveTaskRef,
  type OperationOptions,
} from "@bitig/core";
import { formatSuccessResult } from "../errors";
import { registerCheckpointTools } from "./checkpoints";
import { runTool, type ToolContext } from "./context";
import { TASK_REF } from "./schemas";

function registerListComments({ server, storage }: ToolContext): void {
  server.registerTool(
    "list_comments",
    {
      description: "List a task's comments, oldest first",
      annotations: { readOnlyHint: true },
      inputSchema: { taskId: TASK_REF },
    },
    (args, extra) =>
      runTool(async () => {
        const opts = { signal: extra.signal };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        return formatSuccessResult(await storage.getComments(taskId, opts));
      }),
  );
}

function registerAddComment({ server, storage, actorFor }: ToolContext): void {
  server.registerTool(
    "add_comment",
    {
      description:
        "Add a Markdown comment to a task: context worth keeping for later, a decision, or a question for a person. People answer with comments too.",
      inputSchema: {
        taskId: TASK_REF,
        body: CommentBodySchema,
        author: CommentAuthorSchema.optional().describe("Your name, e.g. claude"),
        authorType: CommentAuthorTypeSchema.optional().describe(
          "agent (the default) or human, when relaying a person's own words",
        ),
      },
    },
    (args, extra) =>
      runTool(async () => {
        const opts: OperationOptions = { signal: extra.signal, actor: actorFor(extra) };
        const taskId = await resolveTaskRef(storage, args.taskId, opts);
        const comment = await storage.addComment({ ...args, taskId, authorType: args.authorType ?? "agent" }, opts);
        return formatSuccessResult(comment);
      }),
  );
}

function registerDeleteComment({ server, storage, actorFor }: ToolContext): void {
  server.registerTool(
    "delete_comment",
    {
      description: "Permanently delete a comment by its ID",
      annotations: { destructiveHint: true },
      inputSchema: { id: IdSchema },
    },
    (args, extra) =>
      runTool(async () => {
        await storage.deleteComment(args.id, { signal: extra.signal, actor: actorFor(extra) });
        return formatSuccessResult({ success: true, deletedCommentId: args.id });
      }),
  );
}

export function registerCommentTools(context: ToolContext): void {
  registerListComments(context);
  registerAddComment(context);
  // Registered between add_comment and delete_comment to keep the tool list order stable.
  registerCheckpointTools(context);
  registerDeleteComment(context);
}
