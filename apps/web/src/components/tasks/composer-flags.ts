import { canSwitchT3Model, type AgentRunState, type T3ModelSelection } from "@bitig/core";
import type { TaskCommentsT3Context } from "./t3-run-state";

export type ComposerFlags = ReturnType<typeof deriveComposerT3Flags>;

const OFFLINE_FLAGS = {
  hasReachableT3Run: false,
  showModelPicker: false,
  canSwitch: false,
  switchSelection: null as T3ModelSelection | null,
  startFreshSession: false,
  isAgentWorking: false,
  willReplyToAgent: false,
  willSteer: false,
};

const WORKING_T3_STATES = new Set<AgentRunState>(["working", "queued", "waiting_subagent"]);

function canSteerActiveRun(state: AgentRunState, pauseRequested: boolean | undefined): boolean {
  if (!WORKING_T3_STATES.has(state)) return false;
  return state !== "queued" && !pauseRequested;
}

function isWaitingForReply(state: AgentRunState, needsHuman: boolean, canSwitch: boolean): boolean {
  return state === "waiting_for_approval" || (needsHuman && canSwitch);
}

export function deriveComposerT3Flags(args: {
  readonly t3: TaskCommentsT3Context | undefined;
  readonly needsHuman: boolean;
  readonly modelSelection: T3ModelSelection | null;
  readonly freshSession: boolean;
  readonly steer: boolean;
}) {
  const { t3, needsHuman, modelSelection, freshSession, steer } = args;
  if (!t3 || t3.run.state === "offline") return OFFLINE_FLAGS;

  const showModelPicker = t3.capabilities.length > 0;
  const canSwitch = canSwitchT3Model(t3.run.state);
  const switchSelection = showModelPicker && canSwitch ? modelSelection : null;
  const startFreshSession = canSwitch && freshSession;
  const waiting = isWaitingForReply(t3.run.state, needsHuman, canSwitch);
  return {
    hasReachableT3Run: true,
    showModelPicker,
    canSwitch,
    switchSelection,
    startFreshSession,
    isAgentWorking: WORKING_T3_STATES.has(t3.run.state),
    willReplyToAgent: waiting || switchSelection !== null || startFreshSession,
    willSteer: steer && canSteerActiveRun(t3.run.state, t3.run.pauseRequested),
  };
}
export function composerVisuals(isDragging: boolean, flags: ComposerFlags, resolvedAgentName: string) {
  const borderClass = isDragging
    ? "border-accent bg-accent-soft/20"
    : flags.willReplyToAgent
      ? "border-accent"
      : "border-rule";
  const placeholder = flags.willSteer
    ? `Steer ${resolvedAgentName}\u2026`
    : flags.willReplyToAgent
      ? `Reply to ${resolvedAgentName}\u2026`
      : "Add a comment\u2026";
  return { borderClass, placeholder };
}
