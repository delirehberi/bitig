/**
 * Only these project and thread orchestration tools may ever be called on a T3 host.
 *
 * Project changes are limited to registering an existing host folder as a T3 project
 * (`t3_project_create`, always with an explicit `workspaceRoot` and never with
 * `createWorkspaceRootIfMissing`) and unregistering it (`t3_project_delete`, which leaves the
 * folder on disk), both owner-only (#BIT-148). Bitig never edits or clones T3 projects and
 * never creates, moves or deletes files on the host.
 */
export const T3_ALLOWED_MCP_TOOLS = [
  "t3_project_list",
  "t3_project_create",
  "t3_project_delete",
  "orchestrator_capabilities",
  "t3_thread_list",
  "t3_thread_launch",
  "t3_thread_read",
  "t3_worktree_list",
  "t3_pending_request",
  "t3_thread_send",
  "t3_thread_interrupt",
  "t3_thread_organize",
  "t3_thread_configure",
] as const;

export type T3AllowedMcpTool = (typeof T3_ALLOWED_MCP_TOOLS)[number];

export const T3_EXPIRY_WARNING_DAYS = 5;
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const T3_EXPIRY_WARNING_MS = T3_EXPIRY_WARNING_DAYS * MS_PER_DAY;
export const T3_PROMPT_COMMENTS_LIMIT = 5;
