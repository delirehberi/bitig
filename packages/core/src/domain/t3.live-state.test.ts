import { describe, expect, it } from "vitest";
import { deriveLiveAgentRunState, isActiveAgentRunState } from "./t3";

describe("deriveLiveAgentRunState", () => {
  it("maps pending requests or questions to waiting_for_approval, and waiting without requests to working (#BIT-280)", () => {
    expect(deriveLiveAgentRunState({ threadStatus: "running", pendingQuestionIds: ["req-1"] })).toBe(
      "waiting_for_approval",
    );
    expect(deriveLiveAgentRunState({ threadStatus: "running", pendingRequestCount: 1 })).toBe(
      "waiting_for_approval",
    );
    expect(deriveLiveAgentRunState({ threadStatus: "waiting", pendingRequestCount: 1 })).toBe(
      "waiting_for_approval",
    );
    expect(deriveLiveAgentRunState({ threadStatus: "waiting", pendingRequestIds: ["req-2"] })).toBe(
      "waiting_for_approval",
    );
    expect(deriveLiveAgentRunState({ threadStatus: "waiting" })).toBe("working");
    expect(deriveLiveAgentRunState({ threadStatus: "waiting", pendingRequestCount: 0 })).toBe("working");
    expect(
      deriveLiveAgentRunState({
        thread: { status: "waiting", pendingRequestCount: 0, activeRunId: null },
        pendingRequestIds: [],
      }),
    ).toBe("working");
  });

  it("maps running, completed, failed, and interrupted states", () => {
    expect(deriveLiveAgentRunState({ threadStatus: "running" })).toBe("working");
    expect(deriveLiveAgentRunState({ threadStatus: "completed" })).toBe("finished");
    expect(deriveLiveAgentRunState({ threadStatus: "idle", latestRunStatus: "completed" })).toBe("finished");
    expect(deriveLiveAgentRunState({ threadStatus: "failed" })).toBe("failed");
    expect(deriveLiveAgentRunState({ threadStatus: "interrupted" })).toBe("stopped");
  });

  it("keeps completed and idle runs working while non-PR-watch background tasks are pending (#BIT-280)", () => {
    const commandTask = { taskId: "cmd-make-1", kind: "command", description: "make check" };
    const prWatchTask = {
      taskId: "pull-request-watch:github.com/delirehberi/bitig#42",
      kind: "monitor",
      description: "Watching pull request #42",
      awaited: true,
    };

    expect(
      deriveLiveAgentRunState({
        threadStatus: "completed",
        pendingBackgroundTasks: [commandTask],
      }),
    ).toBe("working");
    expect(
      deriveLiveAgentRunState({
        threadStatus: "idle",
        latestRunStatus: "completed",
        settled: true,
        pendingBackgroundTasks: [commandTask],
      }),
    ).toBe("working");
    expect(
      deriveLiveAgentRunState({
        thread: {
          status: "completed",
          activeRunId: null,
          pendingRequestCount: 0,
          pendingBackgroundTasks: [commandTask],
        },
        recentRuns: [{ status: "completed" }],
        pendingRequestIds: [],
      }),
    ).toBe("working");

    // PR-watch entries alone do not hold a completed or idle run in working.
    expect(
      deriveLiveAgentRunState({
        threadStatus: "completed",
        pendingBackgroundTasks: [prWatchTask],
      }),
    ).toBe("finished");
    expect(
      deriveLiveAgentRunState({
        threadStatus: "idle",
        latestRunStatus: "completed",
        pendingBackgroundTasks: [prWatchTask],
      }),
    ).toBe("finished");
    expect(
      deriveLiveAgentRunState({
        threadStatus: "completed",
        pendingBackgroundTasks: [],
      }),
    ).toBe("finished");

    // Mixed PR-watch and real background work still keeps the run working.
    expect(
      deriveLiveAgentRunState({
        threadStatus: "completed",
        pendingBackgroundTasks: [prWatchTask, commandTask],
      }),
    ).toBe("working");

    // Pending requests still take precedence over background work, and failed/stopped runs stay terminal.
    expect(
      deriveLiveAgentRunState({
        threadStatus: "completed",
        pendingRequestCount: 1,
        pendingBackgroundTasks: [commandTask],
      }),
    ).toBe("waiting_for_approval");
    expect(
      deriveLiveAgentRunState({
        threadStatus: "failed",
        pendingBackgroundTasks: [commandTask],
      }),
    ).toBe("failed");
    expect(
      deriveLiveAgentRunState({
        threadStatus: "interrupted",
        pendingBackgroundTasks: [commandTask],
      }),
    ).toBe("stopped");
    expect(
      deriveLiveAgentRunState({
        threadStatus: "idle",
        latestRunStatus: "failed",
        pendingBackgroundTasks: [commandTask],
      }),
    ).toBe("failed");
  });

  it("identifies queued, working, waiting_for_approval, waiting_subagent, and limited as active agent run states", () => {
    expect(isActiveAgentRunState("queued")).toBe(true);
    expect(isActiveAgentRunState("working")).toBe(true);
    expect(isActiveAgentRunState("waiting_for_approval")).toBe(true);
    expect(isActiveAgentRunState("waiting_subagent")).toBe(true);
    // A run paused until a provider is available again still owns its task (#BIT-299).
    expect(isActiveAgentRunState("limited")).toBe(true);
    expect(isActiveAgentRunState("finished")).toBe(false);
    expect(isActiveAgentRunState("failed")).toBe(false);
    expect(isActiveAgentRunState("stopped")).toBe(false);
    expect(isActiveAgentRunState("offline")).toBe(false);
  });
});
