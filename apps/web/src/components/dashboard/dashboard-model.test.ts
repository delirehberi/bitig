import type { AgentRun, Project, Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { resolveWorkspaceActiveSessions, type ResolvedProjectActiveSession } from "../projects/activeSessions";
import { POSSIBLY_STUCK_AFTER_MS } from "../tasks/task-run-liveness";
import {
  buildAttentionItems,
  countNeedsYou,
  findStalledTasks,
  isPossiblyStuckSession,
  workingSessions,
  type DashboardInput,
} from "./dashboard-model";

const NOW = new Date("2026-03-10T12:00:00.000Z");
const LONG_AGO = "2026-03-01T00:00:00.000Z";
const RECENT = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS / 2).toISOString();

const ALPHA: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Alpha",
  key: "ALP",
  description: "",
  kind: "paid",
  createdAt: LONG_AGO,
  updatedAt: LONG_AGO,
};
const ARCHIVED_PROJECT_ID = "01940000-0000-7000-8000-000000000009";

let taskNumber = 0;
function task(overrides: Partial<Task> = {}): Task {
  taskNumber += 1;
  return {
    id: `01940000-0000-7000-8000-${String(100 + taskNumber).padStart(12, "0")}`,
    projectId: ALPHA.id,
    title: `Task ${String(taskNumber)}`,
    description: "",
    status: "in_progress",
    number: taskNumber,
    isPublic: false,
    createdAt: LONG_AGO,
    updatedAt: LONG_AGO,
    ...overrides,
  };
}

function run(forTask: Task, state: AgentRun["state"], updatedAt = LONG_AGO): AgentRun {
  return {
    id: `01940000-0000-7000-8000-${String(900 + Number(forTask.number)).padStart(12, "0")}`,
    taskId: forTask.id,
    t3ProjectId: "t3",
    threadId: `thread-${forTask.id}`,
    link: `https://t3.example.test/${forTask.id}`,
    state,
    startedAt: LONG_AGO,
    updatedAt,
  };
}

function input(tasks: Task[], runs: AgentRun[] = [], projects: Project[] = [ALPHA]): DashboardInput {
  return { projects, tasks, runs, sessions: resolveWorkspaceActiveSessions(projects, tasks, runs) };
}

describe("buildAttentionItems", () => {
  it("lists each reason, most urgent first and oldest first within a reason", () => {
    const waiting = task({ title: "Waiting thread" });
    const question = task({ title: "Question", needsHuman: "Which plan?", updatedAt: "2026-03-05T00:00:00.000Z" });
    const olderQuestion = task({
      title: "Older question",
      needsHuman: "Pick a name",
      updatedAt: "2026-03-02T00:00:00.000Z",
    });
    const stopped = task({ title: "Stopped agent" });
    const done = task({ title: "Done", status: "done", completedAt: "2026-03-08T00:00:00.000Z" });

    const items = buildAttentionItems(
      input(
        [done, stopped, question, olderQuestion, waiting],
        [run(waiting, "waiting_for_approval"), run(stopped, "failed")],
      ),
    );

    expect(items.map((item) => [item.reason, item.title])).toEqual([
      ["thread_waiting", "Waiting thread"],
      ["needs_human", "Older question"],
      ["needs_human", "Question"],
      ["agent_stopped", "Stopped agent"],
      ["review_done", "Done"],
    ]);
    expect(items[0]).toMatchObject({
      code: `ALP-${String(waiting.number)}`,
      threadLink: `https://t3.example.test/${waiting.id}`,
    });
    expect(items[1]?.detail).toBe("Pick a name");
    expect(items[3]?.detail).toBe("failed");
  });

  it("shows a task once, under its most urgent reason, keeping the question text when waiting", () => {
    const both = task({ needsHuman: "Approve the plan" });
    const items = buildAttentionItems(input([both], [run(both, "waiting_for_approval")]));
    expect(items).toHaveLength(1);
    expect(items[0]?.reason).toBe("thread_waiting");
    expect(items[0]?.detail).toBe("Approve the plan");
  });

  it("ignores ended runs whose task is no longer in progress, and archived tasks", () => {
    const finished = task({ status: "done", completedAt: LONG_AGO });
    const archived = task({ status: "archived", needsHuman: "stale question" });
    const items = buildAttentionItems(input([finished, archived], [run(finished, "finished")]));
    expect(items.map((item) => item.reason)).toEqual(["review_done"]);
  });

  it("keeps a done task out of review while its run is still active, and lists it once the run ends", () => {
    const stillWorking = task({ status: "done", completedAt: "2026-03-08T00:00:00.000Z" });
    const runEnded = task({ status: "done", completedAt: "2026-03-09T00:00:00.000Z" });
    const noRun = task({ status: "done", completedAt: "2026-03-07T00:00:00.000Z" });
    const items = buildAttentionItems(
      input([stillWorking, runEnded, noRun], [run(stillWorking, "working"), run(runEnded, "finished")]),
    );
    expect(items).toEqual([
      expect.objectContaining({ key: noRun.id, reason: "review_done", since: "2026-03-07T00:00:00.000Z" }),
      expect.objectContaining({ key: runEnded.id, reason: "review_done", since: "2026-03-09T00:00:00.000Z" }),
    ]);
  });

  it("flags an open in-progress task with a finished run as agent_stopped, unless needsHuman is set", () => {
    const silentEnd = task({ title: "Ended without completing" });
    const asking = task({ title: "Ended after asking", needsHuman: "Which branch?" });
    const items = buildAttentionItems(
      input([silentEnd, asking], [run(silentEnd, "finished", RECENT), run(asking, "finished", RECENT)]),
    );
    expect(items).toEqual([
      expect.objectContaining({
        key: asking.id,
        reason: "needs_human",
        detail: "Which branch?",
      }),
      expect.objectContaining({
        key: silentEnd.id,
        reason: "agent_stopped",
        detail: "finished",
        since: RECENT,
        threadLink: `https://t3.example.test/${silentEnd.id}`,
      }),
    ]);
  });

  it("surfaces each Backlog task once as awaiting approval, whatever else it carries", () => {
    const backlog = task({ title: "Agent idea", status: "todo", pendingApproval: true });
    const backlogQuestion = task({ status: "todo", pendingApproval: true, needsHuman: "Worth doing?" });
    const backlogThread = task({ pendingApproval: true });
    const items = buildAttentionItems(
      input([backlog, backlogQuestion, backlogThread], [run(backlogThread, "waiting_for_approval")]),
    );
    expect(items.map((item) => item.reason)).toEqual(["awaiting_approval", "awaiting_approval", "awaiting_approval"]);
    expect(items.map((item) => item.task?.id)).toEqual([backlog.id, backlogQuestion.id, backlogThread.id]);
  });

  it("leaves archived Backlog tasks out", () => {
    const archivedBacklog = task({ status: "archived", pendingApproval: true });
    expect(buildAttentionItems(input([archivedBacklog]))).toEqual([]);
  });

  it("does not treat an offline or waiting_subagent run as waiting on the person", () => {
    const offline = task();
    const umbrella = task();
    const child = task();
    expect(
      buildAttentionItems(
        input(
          [offline, umbrella, child],
          [
            run(offline, "offline"),
            { ...run(umbrella, "waiting_subagent"), waitingForTaskId: child.id },
            run(child, "working"),
          ],
        ),
      ),
    ).toEqual([]);
  });

  it("ignores tasks of projects that are not shown", () => {
    const hidden = task({ projectId: ARCHIVED_PROJECT_ID, needsHuman: "hidden" });
    expect(buildAttentionItems(input([hidden]))).toEqual([]);
  });

  it("lists project-level threads waiting for input", () => {
    const items = buildAttentionItems({
      projects: [ALPHA],
      tasks: [],
      runs: [],
      sessions: resolveWorkspaceActiveSessions(
        [ALPHA],
        [],
        [],
        [
          {
            threadId: "thread-project",
            projectId: ALPHA.id,
            t3ProjectId: "t3",
            state: "waiting_for_approval",
            title: "Project chat",
            updatedAt: RECENT,
          },
        ],
      ),
    });
    expect(items).toEqual([
      expect.objectContaining({
        key: "thread-project",
        reason: "thread_waiting",
        title: "Project chat",
        since: RECENT,
      }),
    ]);
    expect(items[0]?.task).toBeUndefined();
  });
});

describe("workingSessions", () => {
  it("keeps working and waiting_subagent threads, longest running first", () => {
    const first = task();
    const second = task();
    const umbrella = task();
    const waiting = task();
    const sessions = resolveWorkspaceActiveSessions(
      [ALPHA],
      [first, second, umbrella, waiting],
      [
        { ...run(second, "working"), startedAt: "2026-03-09T00:00:00.000Z" },
        { ...run(umbrella, "waiting_subagent"), waitingForTaskId: second.id, startedAt: "2026-03-07T00:00:00.000Z" },
        { ...run(first, "working"), startedAt: "2026-03-08T00:00:00.000Z" },
        run(waiting, "waiting_for_approval"),
      ],
    );
    expect(workingSessions(sessions).map((session) => session.taskId)).toEqual([umbrella.id, first.id, second.id]);
  });
});

describe("isPossiblyStuckSession", () => {
  const STALE = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS - 1).toISOString();
  const EXACTLY_THRESHOLD = new Date(NOW.getTime() - POSSIBLY_STUCK_AFTER_MS).toISOString();

  function sessionFor(state: AgentRun["state"], updatedAt: string) {
    const forTask = task();
    const [session] = resolveWorkspaceActiveSessions([ALPHA], [forTask], [{ ...run(forTask, state), updatedAt }]);
    if (session === undefined) throw new Error("expected an active session");
    return session;
  }

  it("flags a working thread that has not changed for longer than the threshold", () => {
    expect(isPossiblyStuckSession(sessionFor("working", STALE), NOW)).toBe(true);
  });

  it("keeps a working thread at exactly the threshold, and a recently updated one, as working", () => {
    expect(isPossiblyStuckSession(sessionFor("working", EXACTLY_THRESHOLD), NOW)).toBe(false);
    expect(isPossiblyStuckSession(sessionFor("working", RECENT), NOW)).toBe(false);
  });

  it("does not flag waiting_subagent or queued sessions, however old", () => {
    expect(isPossiblyStuckSession(sessionFor("waiting_subagent", STALE), NOW)).toBe(false);
    expect(isPossiblyStuckSession(sessionFor("queued", STALE), NOW)).toBe(false);
  });

  it("does not flag a session whose update time is unknown or unparseable", () => {
    const unknownUpdate: ResolvedProjectActiveSession = {
      threadId: "thread-unknown",
      projectId: ALPHA.id,
      state: "working",
      title: "No update time",
    };
    expect(isPossiblyStuckSession(unknownUpdate, NOW)).toBe(false);
    expect(isPossiblyStuckSession(sessionFor("working", "not-a-date"), NOW)).toBe(false);
  });
});

describe("countNeedsYou", () => {
  it("counts the waiting items, Backlog approvals and stalled tasks apart", () => {
    const question = task({ needsHuman: "Postgres or SQLite?" });
    const backlog = task({ status: "todo", pendingApproval: true });
    const stuck = task();
    const data = input([question, backlog, stuck]);
    expect(countNeedsYou(buildAttentionItems(data), findStalledTasks(data, NOW))).toEqual({
      waitingOnYou: 1,
      awaitingApproval: 1,
      stalled: 1,
    });
  });
});

describe("findStalledTasks", () => {
  it("lists idle in-progress tasks with no run or an offline run, longest idle first", () => {
    const noRun = task({ title: "Never started", updatedAt: "2026-03-03T00:00:00.000Z" });
    const offline = task({ title: "Host offline", updatedAt: "2026-03-02T00:00:00.000Z" });
    const stalled = findStalledTasks(input([noRun, offline], [run(offline, "offline")]), NOW);
    expect(stalled.map((entry) => entry.task.title)).toEqual(["Host offline", "Never started"]);
    expect(stalled[0]?.lastRun?.state).toBe("offline");
    expect(stalled[1]?.lastRun).toBeUndefined();
    expect(stalled[1]?.code).toBe(`ALP-${String(noRun.number)}`);
  });

  it("skips tasks with an active (including waiting_subagent) or ended run, a question, recent activity, or another status", () => {
    const working = task();
    const umbrella = task();
    const ended = task();
    const asking = task({ needsHuman: "help" });
    const recent = task({ updatedAt: RECENT });
    const todo = task({ status: "todo" });
    const stalled = findStalledTasks(
      input(
        [working, umbrella, ended, asking, recent, todo],
        [
          run(working, "working"),
          { ...run(umbrella, "waiting_subagent"), waitingForTaskId: working.id },
          run(ended, "stopped"),
        ],
      ),
      NOW,
    );
    expect(stalled).toEqual([]);
  });
});
