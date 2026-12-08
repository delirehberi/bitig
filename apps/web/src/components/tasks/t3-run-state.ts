import type { AgentRun, AgentRunState, T3ModelCapability } from "@bitig/core";

/** The task's T3 thread, when it has one, so a reply can switch the thread's model (#BIT-119). */
export interface TaskCommentsT3Context {
  readonly run: AgentRun;
  readonly capabilities: readonly T3ModelCapability[];
  readonly hasPermissionRequest?: boolean | undefined;
}

function displayNameFromCapabilities(run: AgentRun, capabilities: readonly T3ModelCapability[]): string | undefined {
  if (run.providerInstanceId) {
    const byProvider = capabilities.find((c) => c.providerInstanceId === run.providerInstanceId);
    if (byProvider?.displayName) return byProvider.displayName;
  }
  if (run.model) {
    const byModel = capabilities.find((c) => c.model === run.model);
    if (byModel?.displayName) return byModel.displayName;
  }
  return undefined;
}

function knownProviderLabel(providerInstanceId: string | undefined): string | undefined {
  if (!providerInstanceId) return undefined;
  const prov = providerInstanceId.toLowerCase();
  if (prov.includes("codex")) return "Codex";
  if (prov.includes("claude")) return "Claude";
  if (prov.includes("antigravity") || prov.includes("gemini")) return "Antigravity";
  return undefined;
}

const CODEX_MODEL_PREFIXES = ["gpt-", "o1", "o3"];

function knownModelLabel(model: string | undefined): string | undefined {
  if (!model) return undefined;
  const lower = model.toLowerCase();
  if (CODEX_MODEL_PREFIXES.some((p) => lower.startsWith(p)) || lower.includes("codex")) return "Codex";
  if (lower.startsWith("claude")) return "Claude";
  if (lower.startsWith("gemini")) return "Antigravity";
  return undefined;
}

function resolveT3RunAgentName({ run, capabilities }: TaskCommentsT3Context): string | undefined {
  const fromCap = displayNameFromCapabilities(run, capabilities);
  if (fromCap) return fromCap;
  const fromProv = knownProviderLabel(run.providerInstanceId);
  if (fromProv) return fromProv;
  const fromModel = knownModelLabel(run.model);
  if (fromModel) return fromModel;
  if (run.providerInstanceId) {
    return run.providerInstanceId.charAt(0).toUpperCase() + run.providerInstanceId.slice(1);
  }
  return undefined;
}

/** Picks a human-friendly agent label (e.g. "Codex", "Claude") from the T3 run and capability list. */
export function agentNameForT3(t3: TaskCommentsT3Context | undefined, fallbackAuthor?: string): string {
  if (t3) {
    const resolved = resolveT3RunAgentName(t3);
    if (resolved) return resolved;
  }
  if (fallbackAuthor && fallbackAuthor.trim().length > 0) {
    return fallbackAuthor;
  }
  return "Agent";
}

/** Display labels and badge styles for T3 thread states, shared by task and project T3 panels. */
export const STATE_LABELS: Record<AgentRunState, string> = {
  queued: "queued",
  working: "working",
  waiting_for_approval: "waiting for approval",
  waiting_subagent: "waiting for subagent",
  limited: "paused at usage limit",
  finished: "finished",
  failed: "failed",
  stopped: "stopped",
  offline: "offline",
};

export const STATE_BADGE_CLASSES: Record<AgentRunState, string> = {
  queued: "border-accent/40 bg-accent-soft text-accent-ink",
  working: "border-accent/40 bg-accent-soft text-accent-ink",
  waiting_for_approval: "border-danger/40 bg-danger-soft text-danger",
  waiting_subagent: "border-accent/40 bg-accent-soft text-accent-ink",
  limited: "border-accent/40 bg-accent-soft text-accent-ink",
  finished: "border-rule bg-paper-2 text-ink-2",
  failed: "border-danger/40 bg-danger-soft text-danger",
  stopped: "border-rule bg-paper-3 text-ink-3",
  offline: "border-rule bg-paper-3 text-ink-3",
};
