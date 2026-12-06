import { z } from "zod";
import { HOST_PROJECTS_ROOT_CONTAINER, HOST_PROJECTS_ROOT_USER, HostFolderPathSchema } from "../host-folder";
import { TimestampSchema } from "../schemas";

export const T3_HOST_KINDS = ["user", "container"] as const;
export type T3HostKind = (typeof T3_HOST_KINDS)[number];
export const T3HostKindSchema = z.enum(T3_HOST_KINDS);

export const T3_HOST_ID_MAX = 200;
export const T3_HOST_LABEL_MAX = 200;
export const T3HostIdSchema = z.string().trim().min(1).max(T3_HOST_ID_MAX);
export const T3HostLabelSchema = z.string().trim().min(1).max(T3_HOST_LABEL_MAX);

/** Default projects root on a T3 host (`~/www` on user-owned hosts, `/var/www` on managed containers, #BIT-146). */
export function defaultT3HostProjectsRoot(kind: T3HostKind = "user"): string {
  return kind === "container" ? HOST_PROJECTS_ROOT_CONTAINER : HOST_PROJECTS_ROOT_USER;
}

export const T3ConnectionStatusSchema = z.strictObject({
  connected: z.boolean(),
  id: T3HostIdSchema.exactOptional(),
  label: T3HostLabelSchema.exactOptional(),
  kind: T3HostKindSchema.exactOptional(),
  projectsRoot: HostFolderPathSchema.exactOptional(),
  mcpUrl: z.string().exactOptional(),
  issuer: z.string().exactOptional(),
  scope: z.string().exactOptional(),
  connectedAt: TimestampSchema.exactOptional(),
  expiresAt: TimestampSchema.exactOptional(),
  expiresInDays: z.number().exactOptional(),
  expiringSoon: z.boolean().exactOptional(),
  expired: z.boolean().exactOptional(),
});

export type T3ConnectionStatus = z.output<typeof T3ConnectionStatusSchema>;

export const T3HostConnectionStatusSchema = z.strictObject({
  id: T3HostIdSchema,
  label: T3HostLabelSchema.exactOptional(),
  kind: T3HostKindSchema,
  projectsRoot: HostFolderPathSchema,
  connected: z.literal(true),
  mcpUrl: z.string(),
  issuer: z.string(),
  scope: z.string().exactOptional(),
  connectedAt: TimestampSchema,
  expiresAt: TimestampSchema,
  expiresInDays: z.number(),
  expiringSoon: z.boolean(),
  expired: z.boolean(),
});

export type T3HostConnectionStatus = z.output<typeof T3HostConnectionStatusSchema>;

export const UpdateT3HostInputSchema = z.strictObject({
  label: z.string().trim().min(1).max(T3_HOST_LABEL_MAX).nullable().exactOptional(),
  kind: T3HostKindSchema.exactOptional(),
  projectsRoot: HostFolderPathSchema.exactOptional(),
});

export type UpdateT3HostInput = z.input<typeof UpdateT3HostInputSchema>;

export const T3StartOAuthInputSchema = z.strictObject({
  mcpUrl: z.string().trim().min(1).max(512),
  hostId: T3HostIdSchema.exactOptional(),
  label: T3HostLabelSchema.exactOptional(),
  kind: T3HostKindSchema.exactOptional(),
  projectsRoot: HostFolderPathSchema.exactOptional(),
});

export type T3StartOAuthInput = z.input<typeof T3StartOAuthInputSchema>;
