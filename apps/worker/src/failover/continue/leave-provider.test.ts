import type {
  AgentRun,
  AgentRunProviderVisit,
  ModelLevelCandidate,
  ProviderHealthEntry,
  RunLevel,
  RuntimeModel,
} from "@bitig/core";
import { describe, expect, it, vi } from "vitest";
import type { FailoverDeps, PlacedRun } from "./deps";
import { leaveProvider } from "./leave-provider";
import type { Stopped } from "./stopped-run";

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const RESET_LATER = "2026-12-08T18:00:00.000Z";
const HOST_ID = "host-1";
const TASK_ID = "task-1";
const PROJECT_ID = "project-1";

const LEVELS: RunLevel[] = [
  { key: "standard", label: "Standard", description: "s", order: 0 },
  { key: "strong", label: "Strong", description: "x", order: 1 },
];
const CATALOG: RuntimeModel[] = [
  { providerInstanceId: "antigravity", model: "gemini-pro" },
  { providerInstanceId: "claudeAgent", model: "claude-opus" },
  { providerInstanceId: "codex", model: "gpt-test", label: "GPT Test" },
];
const CONFIRMED: ModelLevelCandidate[] = [
  {
    providerInstanceId: "antigravity",
    model: "gemini-pro",
    options: null,
    levelKey: "standard",
    rank: 0,
    status: "confirmed",
  },
  {
    providerInstanceId: "claudeAgent",
    model: "claude-opus",
    options: null,
    levelKey: "standard",
    rank: 0,
    status: "confirmed",
  },
];
const EXHAUSTED: ProviderHealthEntry[] = ["antigravity", "claudeAgent"].map((providerInstanceId) => ({
  hostId: HOST_ID,
  providerInstanceId,
  pool: "default",
  status: "limited",
  since: "2026-12-03T09:30:00.000Z",
  until: RESET_LATER,
  untilSource: "parsed",
  reason: null,
}));

const CURRENT_VISIT: AgentRunProviderVisit = {
  providerInstanceId: "antigravity",
  model: "gemini-pro",
  levelKey: "standard",
  startedAt: "2026-12-03T09:00:00.000Z",
};

function setup() {
  const claimAgentRunFailover = vi.fn(() => Promise.resolve({ state: "limited" } as AgentRun));
  const addComment = vi.fn<(input: { body: string }) => Promise<void>>(() => Promise.resolve());
  const runtime = {
    listModels: vi.fn(() => Promise.resolve(CATALOG)),
    launch: vi.fn(),
    switchModel: vi.fn(),
    send: vi.fn(),
  };
  const deps = {
    store: {
      claimAgentRunFailover,
      listRunLevels: vi.fn(() => Promise.resolve(LEVELS)),
      getProjectRunSettings: vi.fn(() => Promise.resolve(null)),
      providerFailover: {
        recordProviderHealth: vi.fn(() => Promise.resolve()),
        listModelLevels: vi.fn(() => Promise.resolve(CONFIRMED)),
        listActiveProviderHealth: vi.fn(() => Promise.resolve(EXHAUSTED)),
        getHostProviderOrder: vi.fn((_hostId: string, providers: readonly { providerInstanceId: string }[]) =>
          Promise.resolve(providers.map((provider) => provider.providerInstanceId)),
        ),
      },
    },
    storage: { addComment },
    runtime,
    commentAuthor: "Bitig",
  } as unknown as FailoverDeps;
  const run = {
    taskId: TASK_ID,
    hostId: HOST_ID,
    providerInstanceId: "antigravity",
    model: "gemini-pro",
    levelKey: "standard",
    state: "failed",
  } as PlacedRun;
  const stopped: Stopped = {
    history: [CURRENT_VISIT],
    visit: CURRENT_VISIT,
    checkpointAt: undefined,
    transientFailovers: 0,
    now: NOW,
  };
  return { deps, run, stopped, claimAgentRunFailover, addComment, runtime };
}

describe("leaveProvider when every configured candidate is exhausted (#BIT-421)", () => {
  it("pauses on configured models until the reset and proposes an unconfigured model without launching it", async () => {
    const { deps, run, stopped, claimAgentRunFailover, addComment, runtime } = setup();

    await leaveProvider(deps, run, {
      stop: { class: "usage_limit", message: "Antigravity has hit its usage limit.", resetAt: RESET_LATER },
      stopped,
      projectId: PROJECT_ID,
    });

    expect(claimAgentRunFailover).toHaveBeenCalledWith(
      run,
      expect.objectContaining({ state: "limited", resumeAt: RESET_LATER }),
      NOW,
    );
    const body = addComment.mock.calls[0]?.[0].body ?? "";
    expect(body).toContain("Proposed: GPT Test");
    expect(body).toContain("cost and suitability unknown");
    expect(runtime.launch).not.toHaveBeenCalled();
    expect(runtime.switchModel).not.toHaveBeenCalled();
    expect(runtime.send).not.toHaveBeenCalled();
  });
});
