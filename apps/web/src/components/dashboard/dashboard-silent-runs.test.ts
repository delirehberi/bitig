import { DEFAULT_RUN_IDLE_MS } from "@bitig/core";
import type { AgentRun, Project, Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { resolveWorkspaceActiveSessions } from "../projects/activeSessions";
import { buildAttentionItems, countNeedsYou, workingNowSessions, type DashboardInput } from "./dashboard-model";

const NOW = new Date("2026-03-10T12:00:00.000Z");
const STARTED_AT = "2026-03-01T00:00:00.000Z";
const SILENT_EVENT_AT = new Date(NOW.getTime() - DEFAULT_RUN_IDLE_MS - 60_000).toISOString();
const SILENT_SINCE = new Date(NOW.getTime() - 60_000).toISOString();
const LIVE_EVENT_AT = new Date(NOW.getTime() - 60_000).toISOString();

const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Alpha",
  key: "ALP",
  description: "",
  kind: "paid",
  createdAt: STARTED_AT,
  updatedAt: STARTED_AT,
};

const TASK: Task = {
  id: "01940000-0000-7000-8000-000000000101",
  projectId: PROJECT.id,
  title: "Long run",
  description: "",
  status: "in_progress",
  number: 1,
  isPublic: false,
  createdAt: STARTED_AT,
  updatedAt: STARTED_AT,
};

function workingRun(lastActivityAt?: string, silentSince?: string): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000901",
    taskId: TASK.id,
    t3ProjectId: "t3",
    threadId: "thread-long-run",
    state: "working",
    startedAt: STARTED_AT,
    updatedAt: STARTED_AT,
    ...(lastActivityAt === undefined ? {} : { lastActivityAt }),
    ...(silentSince === undefined ? {} : { silentSince }),
  };
}

function dashboardFor(run: AgentRun): DashboardInput {
  return {
    projects: [PROJECT],
    tasks: [TASK],
    runs: [run],
    sessions: resolveWorkspaceActiveSessions([PROJECT], [TASK], [run]),
  };
}

describe("silent runs (BIT-393)", () => {
  it("lists a working run the sweep confirmed silent under Needs you, since its last T3 event", () => {
    const run = workingRun(SILENT_EVENT_AT, SILENT_SINCE);

    const items = buildAttentionItems(dashboardFor(run));

    expect(items).toEqual([
      expect.objectContaining({ reason: "silent_run", key: TASK.id, runId: run.id, since: SILENT_EVENT_AT }),
    ]);
  });

  it("keeps a working run with a recent T3 event out of Needs you", () => {
    expect(buildAttentionItems(dashboardFor(workingRun(LIVE_EVENT_AT)))).toEqual([]);
  });

  it("does not treat a stale stored event time as silence, e.g. an umbrella back to working after a long wait", () => {
    expect(buildAttentionItems(dashboardFor(workingRun(SILENT_EVENT_AT)))).toEqual([]);
  });

  it("does not treat a run never checked for activity as silent, so a live run is not restarted on a guess", () => {
    expect(buildAttentionItems(dashboardFor(workingRun()))).toEqual([]);
  });

  it("counts a silent run as waiting on you, not as Backlog", () => {
    const data = dashboardFor(workingRun(SILENT_EVENT_AT, SILENT_SINCE));

    expect(countNeedsYou(buildAttentionItems(data), [])).toEqual({
      waitingOnYou: 1,
      awaitingApproval: 0,
      stalled: 0,
    });
  });

  it("leaves a silent run out of Working now, where it is listed under Needs you", () => {
    const data = dashboardFor(workingRun(SILENT_EVENT_AT, SILENT_SINCE));
    const attention = buildAttentionItems(data);

    expect(workingNowSessions(data.sessions, attention)).toEqual([]);
    expect(workingNowSessions(data.sessions, [])).toHaveLength(1);
  });
});
