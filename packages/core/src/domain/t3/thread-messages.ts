import { z } from "zod";
import type { ProjectT3Thread } from "./project-thread";

/** `plan` is a T3 `proposed_plan` document, rendered apart from agent replies. */
const T3_THREAD_MESSAGE_ROLES = ["user", "assistant", "plan"] as const;
export type T3ThreadMessageRole = (typeof T3_THREAD_MESSAGE_ROLES)[number];
const T3ThreadMessageRoleSchema = z.enum(T3_THREAD_MESSAGE_ROLES);

/** Max messages returned in a single page when reading a project T3 thread (#BIT-131). */
export const PROJECT_T3_MESSAGES_PAGE_LIMIT = 100;
/** Max characters kept per message when reading a project T3 thread (#BIT-131). */
export const PROJECT_T3_MESSAGE_MAX_CHARS = 20_000;

/** One user or assistant message from `t3_thread_read` (`view: "messages"`, #BIT-131). */
export const T3ThreadMessageSchema = z.strictObject({
  position: z.number().int().min(0),
  role: T3ThreadMessageRoleSchema,
  text: z.string(),
  truncated: z.boolean(),
  status: z.string().trim().min(1).max(100).exactOptional(),
  updatedAt: z.string().trim().min(1).max(100).exactOptional(),
});

export type T3ThreadMessage = z.output<typeof T3ThreadMessageSchema>;

export interface ProjectT3ThreadMessagesResponse {
  readonly thread: ProjectT3Thread;
  readonly messages: T3ThreadMessage[];
  readonly nextPosition: number | null;
  readonly hasMore: boolean;
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  readonly stopReason?: string | undefined;
}
