import type { AgentRun, AgentRunState, T3ModelCapability, User } from "@bitig/core";
import { vi } from "vitest";
import type { AuthContextValue } from "../../auth/auth-types";

export const SIGNED_IN_PROFILE: User = {
  id: "01a1ac95-b471-7100-a809-21f894f9c1cd",
  email: "nostr-46f3c7bb@nostr.local",
  username: "nostr-46f3c7bb",
  displayName: "Nostr (46f3c7bb)",
  platformRole: "user",
  status: "active",
  createdAt: "2026-11-05T00:00:00.000Z",
  updatedAt: "2026-11-05T00:00:00.000Z",
};

export function makeAuthContext(profile: User | null): AuthContextValue {
  return {
    status: profile ? "authenticated" : "disabled",
    user: profile?.username ?? null,
    profile,
    memberships: [],
    needsOnboarding: false,
    currentOrg: null,
    currentRole: "owner",
    isAdmin: false,
    selectOrg: vi.fn(),
    refreshAuth: vi.fn().mockResolvedValue(undefined),
    requestSignInCode: vi.fn(),
    requestRegistrationCode: vi.fn(),
    verifyAuthCode: vi.fn(),
    loginWithPassword: vi.fn(),
    loginWithNostr: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    expire: vi.fn(),
  };
}

export const CAPABILITIES: T3ModelCapability[] = [
  {
    providerInstanceId: "claudeAgent",
    displayName: "Claude",
    model: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    options: [
      { id: "effort", values: ["low", "medium", "high"], default: "medium" },
      { id: "fastMode", values: [false, true] },
    ],
  },
  {
    providerInstanceId: "codex",
    displayName: "Codex",
    model: "gpt-6-sol",
    options: [{ id: "reasoningEffort", values: ["low", "high"], default: "low" }],
  },
];

export function makeRun(taskId: string, state: AgentRunState): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000001",
    taskId,
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    state,
    model: "claude-opus-5-5",
    startedAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}
