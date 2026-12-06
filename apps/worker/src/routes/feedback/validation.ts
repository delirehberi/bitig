import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import {
  CreateFeedbackFormInputSchema,
  FeedbackBlockedIpHashSchema,
  MergeTaskFeedbackInputSchema,
  UpdateFeedbackFormInputSchema,
} from "@bitig/core";
import { HTTP_BAD_REQUEST } from "./constants";

export const CreateProjectFeedbackFormBodySchema = CreateFeedbackFormInputSchema.omit({
  projectId: true,
  orgId: true,
});

export const CreateFeedbackFormBodySchema = CreateFeedbackFormInputSchema.omit({ orgId: true });

export const BlockFeedbackIpBodySchema = z.object({
  ipHash: FeedbackBlockedIpHashSchema,
});

export { MergeTaskFeedbackInputSchema, UpdateFeedbackFormInputSchema };

/**
 * JSON body validator that answers `400 { error: "validation_error", details }`
 * with the Zod issues when the body does not match `schema`.
 */
export function jsonBody<T extends z.ZodType>(schema: T) {
  return zValidator("json", schema, (result, c) => {
    if (!result.success) {
      return c.json(
        { error: "validation_error", details: result.error.issues },
        HTTP_BAD_REQUEST,
      );
    }
    return undefined;
  });
}
