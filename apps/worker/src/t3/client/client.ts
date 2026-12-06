import {
  deriveLiveAgentRunState,
  findHostFolderPathIssue,
  hostFolderPathIssueMessage,
  normalizeT3McpUrl,
  type T3AllowedMcpTool,
  type T3GitMetadata,
  type T3InteractionMode,
  type T3ModelCapability,
  T3ModelCapabilitySchema,
  type T3ModelSelection,
  type T3ModelSelectionOption,
  type T3RemoteProject,
  type T3RuntimeMode,
  type T3ThreadListItem,
  type T3WorkspaceStrategy,
} from "@bitig/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { McpError } from "@modelcontextprotocol/sdk/types.js";
import { T3McpError } from "./errors";
import { parseThreadGitMetadata, parseWorktreeCurrentBranch } from "./git-metadata";
import {
  readPendingQuestionsFromListPayload,
  type T3LiveThreadReadout,
  type T3PendingQuestionsReadout,
} from "./live-status";
import { parseThreadMessages, type T3ThreadMessagesReadout } from "./messages";
import { parseModelOptions, parseThreadModelSelection } from "./models";
import {
  parseRemoteProject,
  parseRemoteProjects,
  T3_PROJECT_LIST_MAX_PAGES,
  T3_PROJECT_LIST_PAGE_LIMIT,
} from "./projects";
import {
  assertAllowedTool,
  extractToolPayload,
  MCP_REQUEST_TIMEOUT_CODE,
  StreamableHttpAdapter,
  type T3CallOptions,
  type T3McpClientOptions,
} from "./session";
import {
  fetchActivityTail,
  fetchStopReasonFromActivity,
  latestTurnOf,
  parseThreadStopReason,
  parseTurnEntityNotFound,
  STOP_REASON_TAIL_WINDOW,
  TURN_OUTCOME_ITEM_TYPES,
} from "./stop-reason";
import {
  parsePendingBackgroundTasks,
  parseRecentRuns,
  parseThreadSummary,
  readRunUsageReadout,
} from "./thread-summary";

export class T3McpClient {
  private readonly hostId: string | undefined;
  private readonly mcpUrl: string;
  private readonly accessToken: string;
  private readonly fetchFn: typeof fetch | undefined;

  constructor(options: T3McpClientOptions) {
    this.hostId = options.hostId;
    this.mcpUrl = normalizeT3McpUrl(options.mcpUrl).mcpUrl;
    this.accessToken = options.accessToken;
    this.fetchFn = options.fetchFn;
  }

  async withSession<T>(
    run: (
      callTool: (name: T3AllowedMcpTool, args: Record<string, unknown>) => Promise<Record<string, unknown>>,
    ) => Promise<T>,
    callOptions?: T3CallOptions,
  ): Promise<T> {
    const requestOptions = {
      ...(callOptions?.signal ? { signal: callOptions.signal } : {}),
      ...(callOptions?.timeoutMs !== undefined ? { timeout: callOptions.timeoutMs } : {}),
    };
    const transport = new StreamableHttpAdapter(new URL(this.mcpUrl), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${this.accessToken}`,
        },
      },
      ...(this.fetchFn ? { fetch: this.fetchFn } : {}),
    });

    const client = new Client({
      name: "bitig-worker",
      version: "1.0.0",
    });

    try {
      callOptions?.signal?.throwIfAborted();
      await client.connect(transport, requestOptions);
      return await run(async (name, args) => {
        assertAllowedTool(name);
        callOptions?.signal?.throwIfAborted();
        const result = await client.callTool({ name, arguments: args }, undefined, requestOptions);
        return extractToolPayload(
          result as unknown as {
            isError?: boolean | undefined;
            structuredContent?: unknown;
            content?: unknown;
          },
        );
      });
    } catch (err) {
      if (err instanceof T3McpError) {
        throw err;
      }
      if (callOptions?.signal?.aborted) {
        throw new T3McpError("aborted", "The T3 request was cancelled before it finished");
      }
      if (err instanceof McpError && err.code === MCP_REQUEST_TIMEOUT_CODE) {
        throw new T3McpError("timeout", `T3 host "${this.hostId ?? this.mcpUrl}" did not answer in time. Check that host's connection and retry.`);
      }
      throw new T3McpError("connection_error", `T3 host "${this.hostId ?? this.mcpUrl}" is unreachable. Check that host's connection and retry. ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      await transport.inner.terminateSession().catch(() => undefined);
      await client.close().catch(() => undefined);
    }
  }

  async listProjects(): Promise<T3RemoteProject[]> {
    return this.withSession(async (callTool) => {
      const payload = await callTool("t3_project_list", {});
      return parseRemoteProjects(payload.projects);
    });
  }

  /**
   * Lists every T3 project, following `nextCursor` across pages. `t3_project_list` pages can
   * shift while paging, so a project may appear twice; duplicates are dropped by ID.
   */
  async listAllProjects(options?: T3CallOptions): Promise<T3RemoteProject[]> {
    return this.withSession(async (callTool) => {
      const byId = new Map<string, T3RemoteProject>();
      let cursor: number | undefined;
      for (let page = 0; page < T3_PROJECT_LIST_MAX_PAGES; page += 1) {
        const payload = await callTool("t3_project_list", {
          limit: T3_PROJECT_LIST_PAGE_LIMIT,
          ...(cursor !== undefined ? { cursor } : {}),
        });
        for (const project of parseRemoteProjects(payload.projects)) {
          if (!byId.has(project.id)) byId.set(project.id, project);
        }
        const next = payload.nextCursor;
        if (typeof next !== "number" || !Number.isInteger(next) || next < 0 || next === cursor) {
          return [...byId.values()];
        }
        cursor = next;
      }
      throw new T3McpError(
        "too_many_projects",
        `T3 returned more than ${String(T3_PROJECT_LIST_MAX_PAGES * T3_PROJECT_LIST_PAGE_LIMIT)} projects; cannot check folder registration`,
      );
    }, options);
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
    return this.withSession(async (callTool) => {
      const payload = await callTool("t3_project_create", {
        title: input.title,
        workspaceRoot: input.workspaceRoot,
      });
      const project = parseRemoteProject(
        payload.project && typeof payload.project === "object" ? payload.project : payload,
      );
      if (!project) {
        throw new T3McpError("invalid_response", "T3 registered the folder but did not return the project ID");
      }
      return project;
    }, options);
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
    await this.withSession(async (callTool) => {
      await callTool("t3_project_delete", {
        projectId: t3ProjectId,
        ...(input?.force ? { force: true } : {}),
      });
    }, options);
  }

  async listThreads(input?: {
    readonly allProjects?: boolean | undefined;
    readonly projectId?: string | undefined;
    readonly includeSubagents?: boolean | undefined;
    readonly limit?: number | undefined;
    /** Only threads in these statuses (#BIT-218); omit to list every thread, newest first. */
    readonly statuses?: readonly string[] | undefined;
  }): Promise<T3ThreadListItem[]> {
    return this.withSession(async (callTool) => {
      const payload = await callTool("t3_thread_list", {
        allProjects: input?.allProjects ?? true,
        includeSubagents: input?.includeSubagents ?? false,
        limit: input?.limit ?? 100,
        ...(input?.projectId ? { projectId: input.projectId } : {}),
        ...(input?.statuses && input.statuses.length > 0 ? { statuses: [...input.statuses] } : {}),
      });
      const rawThreads = Array.isArray(payload.threads) ? payload.threads : [];
      const threads: T3ThreadListItem[] = [];
      for (const item of rawThreads) {
        if (!item || typeof item !== "object") {
          continue;
        }
        const rec = item as Record<string, unknown>;
        const threadId =
          typeof rec.threadId === "string" && rec.threadId.trim().length > 0
            ? rec.threadId.trim()
            : typeof rec.id === "string" && rec.id.trim().length > 0
              ? rec.id.trim()
              : "";
        if (!threadId) {
          continue;
        }
        const pendingBackgroundTasks = parsePendingBackgroundTasks(rec.pendingBackgroundTasks);
        threads.push({
          threadId,
          ...(typeof rec.projectId === "string" && rec.projectId.trim().length > 0
            ? { projectId: rec.projectId.trim() }
            : {}),
          ...(typeof rec.title === "string" && rec.title.trim().length > 0
            ? { title: rec.title.trim() }
            : {}),
          ...(typeof rec.link === "string" && rec.link.trim().length > 0
            ? { link: rec.link.trim() }
            : {}),
          ...(typeof rec.status === "string" && rec.status.trim().length > 0
            ? { status: rec.status.trim() }
            : {}),
          ...(typeof rec.pendingRequestCount === "number"
            ? { pendingRequestCount: rec.pendingRequestCount }
            : {}),
          ...(typeof rec.activeRunId === "string" || rec.activeRunId === null
            ? { activeRunId: rec.activeRunId }
            : {}),
          ...(pendingBackgroundTasks !== undefined ? { pendingBackgroundTasks } : {}),
          ...(typeof rec.latestRunId === "string" || rec.latestRunId === null
            ? { latestRunId: rec.latestRunId }
            : {}),
          ...(typeof rec.settled === "boolean" ? { settled: rec.settled } : {}),
          ...(typeof rec.model === "string" && rec.model.trim().length > 0
            ? { model: rec.model.trim() }
            : {}),
          ...(typeof rec.providerInstanceId === "string" && rec.providerInstanceId.trim().length > 0
            ? { providerInstanceId: rec.providerInstanceId.trim() }
            : {}),
          ...(typeof rec.updatedAt === "string" && rec.updatedAt.trim().length > 0
            ? { updatedAt: rec.updatedAt.trim() }
            : {}),
          gitMetadata: parseThreadGitMetadata(rec),
        });
      }
      return threads;
    });
  }

  async listModelCapabilities(): Promise<T3ModelCapability[]> {
    return this.withSession(async (callTool) => {
      const payload = await callTool("orchestrator_capabilities", {});
      const rawTargets = Array.isArray(payload.providers)
        ? payload.providers
        : Array.isArray(payload.targets)
          ? payload.targets
          : [];
      const capabilities: T3ModelCapability[] = [];
      for (const target of rawTargets) {
        if (!target || typeof target !== "object") {
          continue;
        }
        const rec = target as Record<string, unknown>;
        if (rec.canRunChildTask === false) {
          continue;
        }
        const providerInstanceId =
          typeof rec.providerInstanceId === "string" ? rec.providerInstanceId.trim() : "";
        if (!providerInstanceId) {
          continue;
        }
        const driverKind = typeof rec.driverKind === "string" ? rec.driverKind.trim() : undefined;
        const displayName = typeof rec.displayName === "string" ? rec.displayName.trim() : undefined;
        const models = Array.isArray(rec.models) ? rec.models : [];
        for (const modelEntry of models) {
          if (typeof modelEntry === "string" && modelEntry.trim().length > 0) {
            const parsed = T3ModelCapabilitySchema.safeParse({
              providerInstanceId,
              ...(driverKind ? { driverKind } : {}),
              ...(displayName ? { displayName } : {}),
              model: modelEntry.trim(),
            });
            if (parsed.success) {
              capabilities.push(parsed.data);
            }
          } else if (modelEntry && typeof modelEntry === "object") {
            const mRec = modelEntry as Record<string, unknown>;
            const modelSlug =
              typeof mRec.model === "string"
                ? mRec.model.trim()
                : typeof mRec.id === "string"
                  ? mRec.id.trim()
                  : typeof mRec.slug === "string"
                    ? mRec.slug.trim()
                    : "";
            const label =
              typeof mRec.label === "string"
                ? mRec.label.trim()
                : typeof mRec.name === "string"
                  ? mRec.name.trim()
                  : undefined;
            if (!modelSlug) {
              continue;
            }
            const options = parseModelOptions(mRec.options);
            const parsed = T3ModelCapabilitySchema.safeParse({
              providerInstanceId,
              ...(driverKind ? { driverKind } : {}),
              ...(displayName ? { displayName } : {}),
              model: modelSlug,
              ...(label ? { label } : {}),
              ...(options.length > 0 ? { options } : {}),
            });
            if (parsed.success) {
              capabilities.push(parsed.data);
            }
          }
        }
      }
      return capabilities;
    });
  }

  async launchThread(input: {
    projectId: string;
    title: string;
    prompt: string;
    clientRequestId: string;
    workspaceStrategy: T3WorkspaceStrategy;
    /** Base ref for worktree creation (defaults to `HEAD`; set to the umbrella's branch or headSha for child launches, #BIT-190). */
    baseRef?: string | undefined;
    /** Branch name for worktree creation (e.g. `bitig/<child-code>` for child launches, #BIT-190). */
    branch?: string | undefined;
    worktreePath?: string | undefined;
    /** Whether to create the worktree branch from `origin/<baseRef>` (set `false` for local umbrella refs, #BIT-190). */
    startFromOrigin?: boolean | undefined;
    providerInstanceId?: string | undefined;
    model?: string | undefined;
    /** Model options (e.g. effort) sent with the model, in the `t3_thread_configure` shape. */
    options?: readonly T3ModelSelectionOption[] | undefined;
    /** Permission/approval scope for the T3 thread (#BIT-166). */
    runtimeMode?: T3RuntimeMode | undefined;
    /** Interaction mode for the T3 thread, e.g. `plan` for planning conversations (#BIT-270). */
    interactionMode?: T3InteractionMode | undefined;
  }): Promise<{ threadId: string; link?: string | undefined; gitMetadata?: T3GitMetadata | undefined }> {
    return this.withSession(async (callTool) => {
      const args: Record<string, unknown> = {
        projectId: input.projectId,
        title: input.title,
        message: input.prompt,
        clientRequestId: input.clientRequestId,
      };
      if (input.worktreePath) {
        args.workspaceStrategy = { type: "existing_worktree", worktreePath: input.worktreePath };
      } else if (input.workspaceStrategy === "worktree") {
        args.workspaceStrategy = {
          type: "worktree",
          baseRef: input.baseRef ?? "HEAD",
          ...(input.branch ? { branch: input.branch } : {}),
          ...(input.startFromOrigin !== undefined ? { startFromOrigin: input.startFromOrigin } : {}),
        };
      }
      if (input.model) {
        args.modelSelection = {
          model: input.model,
          ...(input.providerInstanceId ? { instanceId: input.providerInstanceId } : {}),
          ...(input.options && input.options.length > 0 ? { options: input.options.map((opt) => ({ id: opt.id, value: opt.value })) } : {}),
        };
      }
      if (input.runtimeMode) args.runtimeMode = input.runtimeMode;
      if (input.interactionMode) args.interactionMode = input.interactionMode;

      const payload = await callTool("t3_thread_launch", args);
      const threadObj =
        payload.thread && typeof payload.thread === "object"
          ? (payload.thread as Record<string, unknown>)
          : undefined;
      const threadId =
        typeof payload.threadId === "string" && payload.threadId.trim().length > 0
          ? payload.threadId.trim()
          : typeof threadObj?.threadId === "string" && threadObj.threadId.trim().length > 0
            ? threadObj.threadId.trim()
            : typeof threadObj?.id === "string" && threadObj.id.trim().length > 0
              ? threadObj.id.trim()
              : "";
      if (!threadId) {
        throw new T3McpError("invalid_response", "t3_thread_launch did not return a threadId");
      }
      const link =
        typeof payload.link === "string" && payload.link.trim().length > 0
          ? payload.link.trim()
          : typeof threadObj?.link === "string" && threadObj.link.trim().length > 0
            ? threadObj.link.trim()
            : undefined;
      const gitMetadata = parseThreadGitMetadata(threadObj ?? payload);
      if (typeof gitMetadata.branch !== "string") {
        const worktreeListPayload = await callTool("t3_worktree_list", {
          threadId,
          refKind: "local",
          limit: 200,
        }).catch((): Record<string, unknown> => ({}));
        const currentBranch = parseWorktreeCurrentBranch(worktreeListPayload);
        if (currentBranch) {
          gitMetadata.branch = currentBranch;
        } else if (input.branch) {
          gitMetadata.branch = input.branch;
        }
      }
      return {
        threadId,
        ...(link ? { link } : {}),
        ...(Object.keys(gitMetadata).length > 0 ? { gitMetadata } : {}),
      };
    });
  }

  async readThreadLiveStatus(threadId: string): Promise<T3LiveThreadReadout> {
    return this.withSession(async (callTool) => {
      const [threadPayload, pendingListPayload, worktreeListPayload] = await Promise.all([
        callTool("t3_thread_read", {
          threadId,
          limit: 5,
          runLimit: 5,
        }),
        callTool("t3_pending_request", {
          action: "list",
          threadId,
        }).catch((): Record<string, unknown> => ({})),
        callTool("t3_worktree_list", {
          threadId,
          refKind: "local",
          limit: 200,
        }).catch((): Record<string, unknown> => ({})),
      ]);

      const thread = parseThreadSummary(threadPayload.thread, threadPayload.pendingBackgroundTasks);
      const gitMetadata = parseThreadGitMetadata(threadPayload.thread);
      if (typeof gitMetadata.branch !== "string") {
        const currentBranch = parseWorktreeCurrentBranch(worktreeListPayload);
        if (currentBranch) {
          gitMetadata.branch = currentBranch;
        }
      }
      const recentRuns = parseRecentRuns(threadPayload.recentRuns);

      const { pendingRequestIds, pendingQuestions, pendingRequestId } = await readPendingQuestionsFromListPayload(
        callTool,
        pendingListPayload,
      );

      const liveState = deriveLiveAgentRunState({
        thread,
        recentRuns,
        pendingRequestIds,
      });
      const ended = liveState === "failed" || liveState === "stopped";
      const tail = ended || liveState === "finished" ? await fetchActivityTail(callTool, threadId, thread) : [];
      // A turn T3 calls completed that ended on the provider's NOT_FOUND message is a failed run (#BIT-336).
      const completedWithError = liveState === "finished" ? parseTurnEntityNotFound(tail) : undefined;
      const stopReason = ended
        ? (parseThreadStopReason(tail) ?? parseThreadStopReason(threadPayload.items))
        : completedWithError;
      const turn = latestTurnOf(tail);
      const failedOnResume =
        stopReason !== undefined &&
        recentRuns.length > 1 &&
        turn.startsWithUserMessage &&
        turn.items.every((record) => typeof record.type === "string" && TURN_OUTCOME_ITEM_TYPES.has(record.type));
      const runUsage = readRunUsageReadout(recentRuns[0]);

      return {
        gitMetadata,
        ...(thread ? { thread: completedWithError ? { ...thread, status: "failed" } : thread } : {}),
        recentRuns: completedWithError
          ? recentRuns.map((run, index) => (index === 0 ? { ...run, status: "failed" } : run))
          : recentRuns,
        ...(failedOnResume ? { failedOnResume } : {}),
        pendingRequestIds,
        pendingQuestions,
        ...(pendingRequestId ? { pendingRequestId } : {}),
        ...(stopReason ? { stopReason } : {}),
        ...(runUsage ? { runUsage } : {}),
      };
    });
  }

  /**
   * Reads pending interactive user questions for a waiting T3 thread (`t3_pending_request`
   * `list` + `read`) without needing a full `t3_thread_read` (#BIT-255).
   */
  async readThreadPendingQuestions(threadId: string): Promise<T3PendingQuestionsReadout> {
    return this.withSession(async (callTool) => {
      const pendingListPayload = await callTool("t3_pending_request", {
        action: "list",
        threadId,
      }).catch((): Record<string, unknown> => ({}));
      return await readPendingQuestionsFromListPayload(callTool, pendingListPayload);
    });
  }

  /**
   * Reads why a failed or stopped T3 thread ended (#BIT-132), using `t3_thread_read` (`view: "activity"`)
   * on the tail of the timeline.
   */
  async readThreadStopReason(threadId: string): Promise<string | undefined> {
    return this.withSession(async (callTool) => {
      const payload = await callTool("t3_thread_read", {
        threadId,
        view: "activity",
        limit: STOP_REASON_TAIL_WINDOW,
        runLimit: 1,
      });
      const thread = parseThreadSummary(payload.thread, payload.pendingBackgroundTasks);
      const itemCount = thread?.itemCount;
      if (typeof itemCount === "number" && itemCount > STOP_REASON_TAIL_WINDOW) {
        return fetchStopReasonFromActivity(callTool, threadId, thread, payload.items);
      }
      return parseThreadStopReason(payload.items);
    });
  }

  /**
   * Reads user and assistant messages from a T3 thread (`t3_thread_read` `view: "messages"`, #BIT-131),
   * paged forward with `afterPosition` (exclusive).
   */
  async readThreadMessages(
    threadId: string,
    options: {
      readonly afterPosition?: number | undefined;
      readonly limit: number;
      readonly maxCharsPerItem: number;
    },
  ): Promise<T3ThreadMessagesReadout> {
    return this.withSession(async (callTool) => {
      const payload = await callTool("t3_thread_read", {
        threadId,
        view: "messages",
        limit: options.limit,
        maxCharsPerItem: options.maxCharsPerItem,
        runLimit: 5,
        ...(options.afterPosition !== undefined ? { afterPosition: options.afterPosition } : {}),
      });
      const thread = parseThreadSummary(payload.thread, payload.pendingBackgroundTasks);
      const recentRuns = parseRecentRuns(payload.recentRuns);
      const messages = parseThreadMessages(payload.items, options.maxCharsPerItem);
      const nextPosition =
        typeof payload.nextPosition === "number" &&
        Number.isInteger(payload.nextPosition) &&
        payload.nextPosition >= 0
          ? payload.nextPosition
          : messages.at(-1)?.position ?? null;
      const hasMore = payload.hasMore === true;
      const liveState = deriveLiveAgentRunState({ thread, recentRuns });
      const stopReason =
        !hasMore && (liveState === "failed" || liveState === "stopped")
          ? await fetchStopReasonFromActivity(callTool, threadId, thread, payload.items)
          : undefined;
      return {
        ...(thread ? { thread } : {}),
        recentRuns,
        messages,
        nextPosition,
        hasMore,
        ...(stopReason ? { stopReason } : {}),
      };
    });
  }

  async sendThreadMessage(input: {
    threadId: string;
    prompt: string;
    clientRequestId?: string | undefined;
    signal?: AbortSignal | undefined;
    timeoutMs?: number | undefined;
  }): Promise<void> {
    await this.withSession(async (callTool) => {
      await callTool("t3_thread_send", {
        threadId: input.threadId,
        message: input.prompt,
        mode: "auto",
        ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
      });
    }, { signal: input.signal, timeoutMs: input.timeoutMs });
  }

  /** The thread's current provider instance, model and options, or `undefined` when T3 does not say. */
  async readThreadModel(threadId: string): Promise<T3ModelSelection | undefined> {
    return this.withSession(async (callTool) => {
      const payload = await callTool("t3_thread_configure", { threadId });
      return parseThreadModelSelection(payload);
    });
  }

  /**
   * Switches the thread's provider instance, model and options. T3 keeps the thread's permission
   * modes and hands the new model a bounded history of the thread.
   */
  async configureThreadModel(threadId: string, selection: T3ModelSelection): Promise<void> {
    await this.withSession(async (callTool) => {
      await callTool("t3_thread_configure", {
        threadId,
        modelSelection: {
          instanceId: selection.providerInstanceId,
          model: selection.model,
          ...(selection.options && selection.options.length > 0
            ? { options: selection.options.map((opt) => ({ id: opt.id, value: opt.value })) }
            : {}),
        },
      });
    });
  }

  async interruptThread(threadId: string): Promise<void> {
    await this.withSession(async (callTool) => {
      await callTool("t3_thread_interrupt", {
        threadId,
        stop: true,
      });
    });
  }

  async settleThread(threadId: string): Promise<void> {
    await this.withSession(async (callTool) => {
      await callTool("t3_thread_organize", {
        action: "settle",
        threadId,
      });
    });
  }

  async respondToPendingRequest(input: {
    threadId: string;
    requestId: string;
    answers: Record<string, string | string[]>;
  }): Promise<void> {
    await this.withSession(async (callTool) => {
      await callTool("t3_pending_request", {
        action: "respond",
        threadId: input.threadId,
        requestId: input.requestId,
        answers: input.answers,
      });
    });
  }
}
