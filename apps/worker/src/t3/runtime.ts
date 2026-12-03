import {
  ModelSwitchRefusedError,
  canSwitchT3Model,
  deriveLiveAgentRunState,
  type AgentRunState,
  type AgentRuntime,
  type LaunchRunInput,
  type LaunchedRun,
  type RunHandle,
  type RunMessage,
  type RunReadout,
  type RuntimeCapabilities,
  type RuntimeModel,
  type RuntimeModelSelection,
} from "@bitig/core";
import type { T3McpClient } from "./client";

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
 * Configures the thread's model, but only while it waits on a person or is past its turn (see
 * `canSwitchT3Model`); otherwise throws `T3ModelSwitchConflictError` before anything changes.
 */
export async function configureIdleT3Thread(
  client: Pick<T3McpClient, "readThreadLiveStatus" | "configureThreadModel">,
  threadId: string,
  selection: RuntimeModelSelection,
): Promise<void> {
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

  await client.configureThreadModel(threadId, selection);
}

export type T3RuntimeClient = Pick<
  T3McpClient,
  "listModelCapabilities" | "launchThread" | "readThreadLiveStatus" | "configureThreadModel" | "sendThreadMessage"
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
    return { state, stopText: live.stopReason };
  }

  async switchModel(run: RunHandle, selection: RuntimeModelSelection): Promise<void> {
    const client = await this.connect(run.hostId);
    await configureIdleT3Thread(client, run.sessionId, selection);
  }

  async send(run: RunHandle, message: RunMessage): Promise<void> {
    const client = await this.connect(run.hostId);
    await client.sendThreadMessage({ threadId: run.sessionId, ...message });
  }
}
