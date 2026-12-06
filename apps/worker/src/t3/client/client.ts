import {
  findHostFolderPathIssue,
  hostFolderPathIssueMessage,
  normalizeT3McpUrl,
  type T3ModelCapability,
  type T3ModelSelection,
  type T3RemoteProject,
  type T3ThreadListItem,
} from "@bitig/core";
import { T3McpError } from "./errors";
import { type LaunchedT3Thread, type LaunchT3ThreadInput, launchThread } from "./launch";
import {
  readPendingQuestions,
  readThreadLiveStatus,
  type T3LiveThreadReadout,
  type T3PendingQuestionsReadout,
} from "./live-status";
import {
  type ReadT3ThreadMessagesOptions,
  readThreadMessages,
  type T3ThreadMessagesReadout,
} from "./messages";
import { listModelCapabilities, parseThreadModelSelection, toT3ModelSelectionArgs } from "./models";
import { listAllProjects, listProjects, registerProject } from "./projects";
import { type T3CallOptions, type T3CallTool, type T3McpClientOptions, withT3Session } from "./session";
import { readThreadStopReason } from "./stop-reason";
import { type ListT3ThreadsInput, listThreads } from "./thread-list";

/** Calls a T3 host's MCP tools. Each method opens its own session, except within `withSession`. */
export class T3McpClient {
  private readonly connection: T3McpClientOptions;

  constructor(options: T3McpClientOptions) {
    this.connection = { ...options, mcpUrl: normalizeT3McpUrl(options.mcpUrl).mcpUrl };
  }

  async withSession<T>(run: (callTool: T3CallTool) => Promise<T>, callOptions?: T3CallOptions): Promise<T> {
    return withT3Session(this.connection, run, callOptions);
  }

  async listProjects(): Promise<T3RemoteProject[]> {
    return this.withSession(listProjects);
  }

  /**
   * Lists every T3 project, following `nextCursor` across pages. `t3_project_list` pages can
   * shift while paging, so a project may appear twice; duplicates are dropped by ID.
   */
  async listAllProjects(options?: T3CallOptions): Promise<T3RemoteProject[]> {
    return this.withSession(listAllProjects, options);
  }

  /**
   * Registers an existing host folder as a T3 project (#BIT-148). Always sends `workspaceRoot`
   * (without it T3 creates a brand-new repository) and never `createWorkspaceRootIfMissing`, so
   * T3 fails instead of creating a missing folder.
   */
  async registerProject(
    input: { readonly title: string; readonly workspaceRoot: string },
    options?: T3CallOptions,
  ): Promise<T3RemoteProject> {
    const issue = findHostFolderPathIssue(input.workspaceRoot);
    if (issue) {
      throw new T3McpError("invalid_path", hostFolderPathIssueMessage(issue));
    }
    return this.withSession((callTool) => registerProject(callTool, input), options);
  }

  /**
   * Unregisters a T3 project. T3 keeps the folder on disk; `force` is needed when the project
   * still has threads.
   */
  async unregisterProject(
    t3ProjectId: string,
    input?: { readonly force?: boolean | undefined },
    options?: T3CallOptions,
  ): Promise<void> {
    await this.withSession(
      (callTool) =>
        callTool("t3_project_delete", { projectId: t3ProjectId, ...(input?.force ? { force: true } : {}) }),
      options,
    );
  }

  async listThreads(input?: ListT3ThreadsInput): Promise<T3ThreadListItem[]> {
    return this.withSession((callTool) => listThreads(callTool, input));
  }

  async listModelCapabilities(): Promise<T3ModelCapability[]> {
    return this.withSession(listModelCapabilities);
  }

  async launchThread(input: LaunchT3ThreadInput): Promise<LaunchedT3Thread> {
    return this.withSession((callTool) => launchThread(callTool, input));
  }

  async readThreadLiveStatus(threadId: string): Promise<T3LiveThreadReadout> {
    return this.withSession((callTool) => readThreadLiveStatus(callTool, threadId));
  }

  /**
   * Reads pending interactive user questions for a waiting T3 thread (`t3_pending_request`
   * `list` + `read`) without needing a full `t3_thread_read` (#BIT-255).
   */
  async readThreadPendingQuestions(threadId: string): Promise<T3PendingQuestionsReadout> {
    return this.withSession((callTool) => readPendingQuestions(callTool, threadId));
  }

  /**
   * Reads why a failed or stopped T3 thread ended (#BIT-132), using `t3_thread_read` (`view: "activity"`)
   * on the tail of the timeline.
   */
  async readThreadStopReason(threadId: string): Promise<string | undefined> {
    return this.withSession((callTool) => readThreadStopReason(callTool, threadId));
  }

  /**
   * Reads user and assistant messages from a T3 thread (`t3_thread_read` `view: "messages"`, #BIT-131),
   * paged forward with `afterPosition` (exclusive).
   */
  async readThreadMessages(threadId: string, options: ReadT3ThreadMessagesOptions): Promise<T3ThreadMessagesReadout> {
    return this.withSession((callTool) => readThreadMessages(callTool, threadId, options));
  }

  async sendThreadMessage(input: {
    threadId: string;
    prompt: string;
    clientRequestId?: string | undefined;
    signal?: AbortSignal | undefined;
    timeoutMs?: number | undefined;
  }): Promise<void> {
    const { threadId, prompt, clientRequestId, signal, timeoutMs } = input;
    await this.withSession(
      (callTool) =>
        callTool("t3_thread_send", {
          threadId,
          message: prompt,
          mode: "auto",
          ...(clientRequestId ? { clientRequestId } : {}),
        }),
      { signal, timeoutMs },
    );
  }

  /** The thread's current provider instance, model and options, or `undefined` when T3 does not say. */
  async readThreadModel(threadId: string): Promise<T3ModelSelection | undefined> {
    return this.withSession(async (callTool) =>
      parseThreadModelSelection(await callTool("t3_thread_configure", { threadId })),
    );
  }

  /**
   * Switches the thread's provider instance, model and options. T3 keeps the thread's permission
   * modes and hands the new model a bounded history of the thread.
   */
  async configureThreadModel(threadId: string, selection: T3ModelSelection): Promise<void> {
    await this.withSession((callTool) =>
      callTool("t3_thread_configure", { threadId, modelSelection: toT3ModelSelectionArgs(selection) }),
    );
  }

  async interruptThread(threadId: string): Promise<void> {
    await this.withSession((callTool) => callTool("t3_thread_interrupt", { threadId, stop: true }));
  }

  async settleThread(threadId: string): Promise<void> {
    await this.withSession((callTool) => callTool("t3_thread_organize", { action: "settle", threadId }));
  }

  async respondToPendingRequest(input: {
    threadId: string;
    requestId: string;
    answers: Record<string, string | string[]>;
  }): Promise<void> {
    const { threadId, requestId, answers } = input;
    await this.withSession((callTool) =>
      callTool("t3_pending_request", { action: "respond", threadId, requestId, answers }),
    );
  }
}
