import { z } from "zod";
import { CheckpointSchema, TimestampSchema } from "./checkpoint-schemas";
import { ProjectSchema, TaskSchema, CommentSchema, WebhookSchema } from "./schema-base";

// ---------------------------------------------------------------------------
// Bundles & Interop
// ---------------------------------------------------------------------------

export const BUNDLE_VERSION = 1 as const;

export const ProjectBundleSchema = z
  .strictObject({
    version: z.literal(BUNDLE_VERSION),
    exportedAt: TimestampSchema,
    project: ProjectSchema,
    tasks: z.array(TaskSchema),
    /** Comments on the bundled tasks, oldest first. Bundles made before comments have none. */
    comments: z.array(CommentSchema).exactOptional(),
    checkpoints: z.array(CheckpointSchema).exactOptional(),
    /** Webhooks belonging to the bundled project, oldest first. Bundles made before webhooks have none. */
    webhooks: z.array(WebhookSchema).exactOptional(),
  })
  .refine((bundle) => bundle.tasks.every((task) => task.projectId === bundle.project.id), {
    message: "All tasks in bundle must belong to the bundled project",
  })
  .refine(
    (bundle) => {
      const taskIds = new Set(bundle.tasks.map((task) => task.id));
      const checkpoints = bundle.checkpoints ?? [];
      return (
        checkpoints.every((checkpoint) => taskIds.has(checkpoint.taskId)) &&
        new Set(checkpoints.map((checkpoint) => checkpoint.id)).size === checkpoints.length &&
        new Set(checkpoints.map((checkpoint) => `${checkpoint.taskId}:${String(checkpoint.stepIndex)}`)).size ===
          checkpoints.length
      );
    },
    { message: "Checkpoints must belong to bundled tasks and have unique IDs and task/step pairs" },
  )
  .refine((bundle) => (bundle.webhooks ?? []).every((webhook) => webhook.projectId === bundle.project.id), {
    message: "All webhooks in bundle must belong to the bundled project",
  })
  .refine(
    (bundle) => {
      const taskIds = new Set(bundle.tasks.map((task) => task.id));
      return (bundle.comments ?? []).every((comment) => taskIds.has(comment.taskId));
    },
    { message: "All comments in bundle must belong to a bundled task" },
  )
  .refine(
    (bundle) => {
      const numbers = bundle.tasks.flatMap((task) => (task.number === undefined ? [] : [task.number]));
      return new Set(numbers).size === numbers.length;
    },
    { message: "Task numbers must be unique within a project" },
  )
  .refine(
    (bundle) => {
      const parentById = new Map<string, string | undefined>();
      for (const task of bundle.tasks) {
        parentById.set(task.id, task.parentId);
      }
      for (const task of bundle.tasks) {
        if (task.parentId === undefined) continue;
        if (task.parentId === task.id || !parentById.has(task.parentId)) return false;
        const visited = new Set<string>([task.id]);
        let current: string | undefined = task.parentId;
        while (current !== undefined) {
          if (visited.has(current)) return false;
          visited.add(current);
          current = parentById.get(current);
        }
      }
      return true;
    },
    { message: "Task parentId in bundle must reference a bundled task without cycles" },
  );

export const BackupBundleSchema = z.strictObject({
  version: z.literal(BUNDLE_VERSION),
  exportedAt: TimestampSchema,
  bundles: z.array(ProjectBundleSchema),
});
