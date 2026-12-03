import { vi } from "vitest";
import type { FailoverDeps } from "../../src/failover/continue";

export function createFailoverRuntime() {
  return {
    capabilities: { inPlaceModelSwitch: true, structuredFailures: false },
    listModels: vi.fn<FailoverDeps["runtime"]["listModels"]>().mockResolvedValue([]),
    switchModel: vi.fn<FailoverDeps["runtime"]["switchModel"]>().mockResolvedValue(undefined),
    send: vi.fn<FailoverDeps["runtime"]["send"]>().mockResolvedValue(undefined),
    readRun: vi.fn<FailoverDeps["runtime"]["readRun"]>().mockResolvedValue({ state: "failed" }),
    readContinuationContext: vi.fn<FailoverDeps["runtime"]["readContinuationContext"]>().mockResolvedValue({
      gitMetadata: { branch: "bitig/BIT-1", worktreePath: "/worktrees/BIT-1", dirty: true },
      messages: [{ role: "assistant", text: "Keep the uncommitted fix." }],
    }),
    launch: vi.fn<FailoverDeps["runtime"]["launch"]>().mockResolvedValue({ sessionId: "replacement-session" }),
  };
}
