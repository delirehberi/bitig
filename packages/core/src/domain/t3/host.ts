import { z } from "zod";
import { HOST_PROJECTS_ROOT_CONTAINER, HOST_PROJECTS_ROOT_USER, HostFolderPathSchema } from "../host-folder";

const T3_HOST_KINDS = ["user", "container"] as const;
export type T3HostKind = (typeof T3_HOST_KINDS)[number];
export const T3HostKindSchema = z.enum(T3_HOST_KINDS);

const T3_HOST_ID_MAX = 200;
const T3_HOST_LABEL_MAX = 200;
export const T3HostIdSchema = z.string().trim().min(1).max(T3_HOST_ID_MAX);
const T3HostLabelSchema = z.string().trim().min(1).max(T3_HOST_LABEL_MAX);

/** Default projects root on a T3 host (`~/www` on user-owned hosts, `/var/www` on managed containers, #BIT-146). */
export function defaultT3HostProjectsRoot(kind: T3HostKind = "user"): string {
  return kind === "container" ? HOST_PROJECTS_ROOT_CONTAINER : HOST_PROJECTS_ROOT_USER;
}

export interface T3ConnectionStatus {
  connected: boolean;
  id?: string;
  label?: string;
  kind?: T3HostKind;
  projectsRoot?: string;
  mcpUrl?: string;
  issuer?: string;
  scope?: string;
  connectedAt?: string;
  expiresAt?: string;
  expiresInDays?: number;
  expiringSoon?: boolean;
  expired?: boolean;
}

export interface T3HostConnectionStatus {
  id: string;
  label?: string;
  kind: T3HostKind;
  projectsRoot: string;
  connected: true;
  mcpUrl: string;
  issuer: string;
  scope?: string;
  connectedAt: string;
  expiresAt: string;
  expiresInDays: number;
  expiringSoon: boolean;
  expired: boolean;
}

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
