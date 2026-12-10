export interface RecordedToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface MockT3ServerState {
  gitMetadata?: Record<string, unknown>;
  worktreeRefs?: Record<string, unknown>[];
  toolErrors?: Record<string, string>;
  /** Makes `t3_pending_request` fail for this action (#BIT-394). */
  failPendingRequestAction?: "list" | "read" | undefined;
  expiresInSeconds: number;
  failMcpConnection: boolean;
  threadStatus: string;
  pendingRequestCount: number;
  pendingRequestIds: string[];
  pendingQuestions: {
    id: string;
    header?: string;
    question: string;
    options?: { label: string; description?: string }[];
  }[];
  recentRunStatus: string;
  /** Start/completion timestamps on the latest run in `t3_thread_read` (#BIT-163). */
  recentRunTiming?: { startedAt?: string; completedAt?: string };
  /** Completed runs `t3_thread_read` lists before the latest one (#BIT-336). */
  earlierRunCount?: number;
  activeRunId: string | null;
  /** Optional `pendingBackgroundTasks` returned by `t3_thread_read` (#BIT-280). */
  pendingBackgroundTasks?: unknown;
  threadModelSelection: Record<string, unknown>;
  threadList: Record<string, unknown>[];
  /** Thread ID the next `t3_thread_launch` returns; defaults to `thread-abc-123`. */
  launchThreadId?: string;
  /** Optional FIFO queue of thread IDs returned by consecutive `t3_thread_launch` calls (#BIT-189). */
  launchThreadIds?: string[];
  /** Environment segment of launch web links, `<origin>/<environmentId>/<threadId>` (#BIT-219). */
  launchEnvironmentId?: string;
  /** Raw `items` returned by `t3_thread_read` (#BIT-131). */
  threadItems?: unknown[];
  /** Override `hasMore` on `t3_thread_read` (#BIT-131). */
  threadHasMore?: boolean;
  /**
   * Registered T3 projects for host folder tests (#BIT-148). When set, `t3_project_list` pages
   * through them (`limit`/`cursor`), `t3_project_create` appends and `t3_project_delete` removes.
   */
  remoteProjects?: { id: string; title: string; workspaceRoot: string }[];
  /** `scopes_supported` in the protected-resource metadata; defaults to `["mcp:tools"]`. */
  resourceScopes?: unknown;
  /** Optional origin override for multi-host tests (#BIT-147); defaults to `T3_ORIGIN`. */
  origin?: string;
  /** Optional bearer token override for multi-host tests (#BIT-147). */
  accessToken?: string;
  /** Optional dynamic client_id override for multi-host tests (#BIT-147). */
  clientId?: string;
  toolCalls: RecordedToolCall[];
}
