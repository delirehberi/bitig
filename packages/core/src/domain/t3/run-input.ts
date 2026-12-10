import { z } from "zod";
import { CommentAuthorSchema, CommentBodySchema } from "../schemas";
import { T3RuntimeModeSchema, T3WorkspaceStrategySchema } from "./launch-modes";
import { T3ModelSelectionOptionsSchema, T3ModelSelectionSchema } from "./models";

export const StartT3ThreadInputSchema = z.strictObject({
  workspaceStrategy: T3WorkspaceStrategySchema.exactOptional(),
  providerInstanceId: z.string().trim().min(1).max(200).exactOptional(),
  model: z.string().trim().min(1).max(200).exactOptional(),
  options: T3ModelSelectionOptionsSchema.exactOptional(),
  modelOptions: T3ModelSelectionOptionsSchema.exactOptional(),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
  level: z.string().trim().min(1).max(64).exactOptional(),
  runtimeMode: T3RuntimeModeSchema.exactOptional(),
});

export type StartT3ThreadInput = z.input<typeof StartT3ThreadInputSchema>;

/**
 * A person's reply to a waiting T3 thread (#BIT-119, #BIT-165): saved as a Bitig comment and sent
 * to the thread. With `modelSelection`, the thread switches to that model first; with `freshSession`,
 * the previous thread is settled and a fresh checkpoint-seeded T3 thread is launched instead.
 */
export const ReplyToT3RunInputSchema = z.strictObject({
  body: CommentBodySchema,
  author: CommentAuthorSchema.exactOptional(),
  modelSelection: T3ModelSelectionSchema.exactOptional(),
  freshSession: z.boolean().exactOptional(),
});

export type ReplyToT3RunInput = z.input<typeof ReplyToT3RunInputSchema>;

export const RespondT3PendingRequestInputSchema = z.strictObject({
  requestId: z.string().trim().min(1).max(256),
  answers: z.record(z.string().min(1).max(200), z.union([z.string().max(4000), z.array(z.string().max(4000)).max(50)])),
});

export type RespondT3PendingRequestInput = z.input<typeof RespondT3PendingRequestInputSchema>;
