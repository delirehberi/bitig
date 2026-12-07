import { DisplayNameSchema, EmailSchema, OrganisationNameSchema, UsernameSchema } from "@bitig/core";
import { z } from "zod";

export const RequestCodeSchema = z.object({
  email: EmailSchema,
});

export const RegisterSchema = z.object({
  email: EmailSchema,
  username: UsernameSchema,
  displayName: DisplayNameSchema,
  inviteToken: z.string().trim().min(1).optional(),
  organisationName: OrganisationNameSchema.optional(),
});

export const VerifyCodeSchema = z.object({
  email: EmailSchema,
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/),
  inviteToken: z.string().trim().min(1).optional(),
  organisationName: OrganisationNameSchema.optional(),
});
