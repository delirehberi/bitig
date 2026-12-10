import { z } from "zod";
import type { ProjectT3Thread } from "./project-thread";
import type { T3PendingQuestion } from "./live";

export const T3_PERMISSION_REQUIRED_MESSAGE = "The agent needs a permission that can only be answered in T3";
/** Shown while Bitig does not know what the thread waits on, e.g. because T3 could not be read. */
export const T3_REQUEST_UNKNOWN_MESSAGE = "The agent is waiting for an answer or a permission. Check the request in T3";
export const T3_PERMISSION_SEND_WARNING =
  "Sending a message may cancel the request the agent is waiting on. Send anyway?";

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
  readonly pendingRequestId?: string | undefined;
  readonly pendingQuestions?: T3PendingQuestion[] | undefined;
  /** T3 did not answer, so empty `pendingQuestions` do not mean a permission request (#BIT-394). */
  readonly pendingRequestUnreadable?: boolean | undefined;
  readonly thread: ProjectT3Thread;
  readonly messages: T3ThreadMessage[];
  readonly nextPosition: number | null;
  readonly hasMore: boolean;
  /** Why the thread stopped or failed (e.g. usage limit, credit exhaustion, runtime error, #BIT-132). */
  readonly stopReason?: string | undefined;
}
