/**
 * The boundary between Bitig and whatever runs agent sessions (#BIT-292). Failover code depends only
 * on `AgentRuntime`, so another runtime can replace T3 by implementing it.
 */

import type {
  AgentRunState,
  T3GitMetadata,
  T3ModelCapability,
  T3ModelSelection,
  T3RuntimeMode,
  T3WorkspaceStrategy,
} from "./t3";

/** A model a host offers. Aliases the shape Bitig already validates and caches. */
export type RuntimeModel = T3ModelCapability;

/** A provider instance, model and options. Aliases the shape Bitig already stores. */
export type RuntimeModelSelection = T3ModelSelection;

export interface RuntimeCapabilities {
  /** The runtime can move an existing run to another model, keeping its conversation and worktree. */
  readonly inPlaceModelSwitch: boolean;
  /** `readRun` reports `structuredFailure`; otherwise only `stopText` explains a stop. */
  readonly structuredFailures: boolean;
}

export interface RunHandle {
  /** The host the run lives on; omitted for the default host. */
  readonly hostId?: string | undefined;
  /** The runtime's own ID for the run (for T3, the thread ID). */
  readonly sessionId: string;
}

export interface LaunchRunInput {
  readonly hostId?: string | undefined;
  /** The runtime's ID of the project to run in. */
  readonly projectId: string;
  readonly title: string;
  readonly prompt: string;
  /** Idempotency key: repeating a launch with the same key must not start a second run. */
  readonly clientRequestId: string;
  readonly workspaceStrategy: T3WorkspaceStrategy;
  /** Base ref of a new worktree. */
  readonly baseRef?: string | undefined;
  /** Branch of a new worktree. */
  readonly branch?: string | undefined;
  /** Bind an existing checkout without creating, resetting or cleaning it. `branch` must match it. */
  readonly worktreePath?: string | undefined;
  /** Whether the worktree branch starts from `origin/<baseRef>`. */
  readonly startFromOrigin?: boolean | undefined;
  /** Omit to use the runtime's default model. */
  readonly selection?: RuntimeModelSelection | undefined;
  readonly runtimeMode?: T3RuntimeMode | undefined;
}

export interface LaunchedRun extends RunHandle {
  readonly link?: string | undefined;
  readonly gitMetadata?: T3GitMetadata | undefined;
}

interface RuntimeFailure {
  /** The runtime's own failure class, e.g. `usage_limit`. */
  readonly class: string;
  /** ISO 8601 time the provider says it is available again. */
  readonly resetAt?: string | undefined;
}

export interface RunReadout {
  readonly state: AgentRunState;
  /** Free text explaining why a failed or stopped run ended, when the runtime has it. */
  readonly stopText?: string | undefined;
  readonly structuredFailure?: RuntimeFailure | undefined;
  /** The stopped turn failed before doing any work in a session carried over from an earlier turn. */
  readonly failedOnResume?: boolean | undefined;
}

export interface RunMessage {
  readonly prompt: string;
  /** Idempotency key: resending with the same key must not post the message twice. */
  readonly clientRequestId?: string | undefined;
}

export interface RunContinuationContext {
  readonly gitMetadata: T3GitMetadata;
  readonly messages: readonly { readonly role: "user" | "assistant" | "plan"; readonly text: string }[];
}

/** The run cannot switch models in its current state; nothing was changed. */
export class ModelSwitchRefusedError extends Error {
  override readonly name: string = "ModelSwitchRefusedError";
  readonly state: AgentRunState;

  constructor(state: AgentRunState, message: string) {
    super(message);
    this.state = state;
  }
}

/** Every method rejects when the host cannot be reached. */
export interface AgentRuntime {
  readonly capabilities: RuntimeCapabilities;
  listModels(hostId?: string): Promise<RuntimeModel[]>;
  launch(input: LaunchRunInput): Promise<LaunchedRun>;
  readRun(run: RunHandle): Promise<RunReadout>;
  readContinuationContext(run: RunHandle): Promise<RunContinuationContext>;
  /**
   * Moves the run to `selection` without continuing it; `send` a message afterwards. Only usable when
   * `capabilities.inPlaceModelSwitch` is true. Rejects with `ModelSwitchRefusedError` while the run
   * is mid-turn or its state does not allow a switch.
   */
  switchModel(run: RunHandle, selection: RuntimeModelSelection): Promise<void>;
  send(run: RunHandle, message: RunMessage): Promise<void>;
}
