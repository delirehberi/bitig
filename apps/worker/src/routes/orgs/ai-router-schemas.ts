import { AI_ROUTER_BASE_URL_MAX, AI_ROUTER_MODEL_MAX, AiRouterApiStyleSchema } from "@bitig/core";
import { z } from "zod";

export const putAiRouterBodySchema = z.strictObject({
  baseUrl: z.string().trim().min(1).max(AI_ROUTER_BASE_URL_MAX).optional(),
  model: z.string().trim().min(1).max(AI_ROUTER_MODEL_MAX).optional(),
  apiToken: z.string().nullable().optional(),
  clearToken: z.boolean().optional(),
  apiStyle: AiRouterApiStyleSchema.optional(),
  enabled: z.boolean().optional(),
});

export const testAiRouterBodySchema = z
  .strictObject({
    baseUrl: z.string().trim().min(1).max(AI_ROUTER_BASE_URL_MAX).optional(),
    model: z.string().trim().min(1).max(AI_ROUTER_MODEL_MAX).optional(),
    apiToken: z.string().min(1).optional(),
    apiStyle: AiRouterApiStyleSchema.optional(),
  })
  .optional();
