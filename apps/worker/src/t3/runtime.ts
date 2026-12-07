import {
  type AgentRunState,
  type AgentRuntime,
  canSwitchT3Model,
  deriveLiveAgentRunState,
  type LaunchedRun,
  type LaunchRunInput,
  ModelSwitchRefusedError,
  type RunContinuationContext,
  type RunHandle,
  type RunMessage,
  type RunReadout,
  type RuntimeCapabilities,
  type RuntimeModel,
  type RuntimeModelSelection,
} from "@bitig/core";
import { type T3McpClient, T3McpError } from "./client";

const CONTEXT_MESSAGE_LIMIT = 6;
const CONTEXT_MESSAGE_MAX_CHARS = 4_000;
const CONTEXT_PAGE_SIZE = 100;
const CONTEXT_MAX_PAGES = 50;

async function recentMessages(client: T3RuntimeClient, sessionId: string): Promise<RunContinuationContext["messages"]> {
  let afterPosition: number | undefined;
  let messages: RunContinuationContext["messages"] = [];
  for (let page = 0; page < CONTEXT_MAX_PAGES; page += 1) {
    const history = await client.readThreadMessages(sessionId, {
      afterPosition,
      limit: CONTEXT_PAGE_SIZE,
      maxCharsPerItem: CONTEXT_MESSAGE_MAX_CHARS,
    });
    messages = [...messages, ...history.messages].slice(-CONTEXT_MESSAGE_LIMIT);
    if (!history.hasMore) return messages;
    if (history.nextPosition === null || history.nextPosition === afterPosition) break;
    afterPosition = history.nextPosition;
  }
  throw new Error("Cannot read the latest continuation messages: history pagination did not finish");
}

/**
 * A model switch was refused because the thread is mid-turn or unreachable (#BIT-119).
 * The route maps it to HTTP 409.
 */
export class T3ModelSwitchConflictError extends ModelSwitchRefusedError {
  override readonly name = "T3ModelSwitchConflictError";
  readonly code = "thread_busy";

  constructor(state: AgentRunState) {
    super(
      state,
      `The T3 thread is ${state.replaceAll("_", " ")}. Switch models only while it waits for you or after its turn ends.`,
    );
  }
}

/**
 * The state of a thread that waits on a person or is past its turn (see `canSwitchT3Model`);
 * otherwise throws `T3ModelSwitchConflictError`.
 */
export async function requireIdleT3ThreadState(
  client: Pick<T3McpClient, "readThreadLiveStatus">,
  threadId: string,
): Promise<AgentRunState> {
  const live = await client.readThreadLiveStatus(threadId);
  const liveState = deriveLiveAgentRunState({
    thread: live.thread,
    recentRuns: live.recentRuns,
    pendingRequestIds: live.pendingRequestIds,
  });
  // A pending request keeps a run id open while the thread waits on a person, so only an
  // active run outside the waiting state counts as mid-turn.
  const midTurn = Boolean(live.thread?.activeRunId) && liveState !== "waiting_for_approval";
  if (!canSwitchT3Model(liveState) || midTurn) {
    throw new T3ModelSwitchConflictError(midTurn ? "working" : liveState);
  }
  return liveState;
}

/**
 * Configures the thread's model, but only while it waits on a person or is past its turn (see
 * `canSwitchT3Model`); otherwise throws `T3ModelSwitchConflictError` before anything changes.
 */
export async function configureIdleT3Thread(
  client: Pick<T3McpClient, "readThreadLiveStatus" | "configureThreadModel">,
  threadId: string,
  selection: RuntimeModelSelection,
): Promise<void> {
  const liveState = await requireIdleT3ThreadState(client, threadId);
  try {
    await client.configureThreadModel(threadId, selection);
  } catch (error) {
    if (error instanceof T3McpError && error.t3Code === "capability_denied") {
      throw new ModelSwitchRefusedError(liveState, error.message);
    }
    throw error;
  }
}

export type T3RuntimeClient = Pick<
  T3McpClient,
  | "listModelCapabilities"
  | "launchThread"
  | "readThreadLiveStatus"
  | "readThreadMessages"
  | "configureThreadModel"
  | "sendThreadMessage"
>;

/** `AgentRuntime` over T3 hosts. T3 only exposes a failure as text, so there is no `structuredFailure`. */
export class T3AgentRuntime implements AgentRuntime {
  readonly capabilities: RuntimeCapabilities = { inPlaceModelSwitch: true, structuredFailures: false };
  private readonly connect: (hostId: string | undefined) => Promise<T3RuntimeClient>;

  constructor(connect: (hostId: string | undefined) => Promise<T3RuntimeClient>) {
    this.connect = connect;
  }

  async listModels(hostId?: string): Promise<RuntimeModel[]> {
    const client = await this.connect(hostId);
    return client.listModelCapabilities();
  }

  async launch(input: LaunchRunInput): Promise<LaunchedRun> {
    const { hostId, selection, ...thread } = input;
    const client = await this.connect(hostId);
    const { threadId, link, gitMetadata } = await client.launchThread({ ...thread, ...selection });
    return { hostId, sessionId: threadId, link, gitMetadata };
  }

  async readRun(run: RunHandle): Promise<RunReadout> {
    const client = await this.connect(run.hostId);
    const live = await client.readThreadLiveStatus(run.sessionId);
    const state = deriveLiveAgentRunState({
      thread: live.thread,
      recentRuns: live.recentRuns,
      pendingRequestIds: live.pendingRequestIds,
    });
    return { state, stopText: live.stopReason, failedOnResume: live.failedOnResume };
  }

  async switchModel(run: RunHandle, selection: RuntimeModelSelection): Promise<void> {
    const client = await this.connect(run.hostId);
    await configureIdleT3Thread(client, run.sessionId, selection);
  }

  async readContinuationContext(run: RunHandle): Promise<RunContinuationContext> {
    const client = await this.connect(run.hostId);
    const [live, messages] = await Promise.all([
      client.readThreadLiveStatus(run.sessionId),
      recentMessages(client, run.sessionId),
    ]);
    return { gitMetadata: live.gitMetadata ?? {}, messages };
  }

  async send(run: RunHandle, message: RunMessage): Promise<void> {
    const client = await this.connect(run.hostId);
    await client.sendThreadMessage({ threadId: run.sessionId, ...message });
  }
}
