import { formatTaskCode, type AgentRun, type Task } from "@bitig/core";
import { describe, expect, it } from "vitest";
import { UNTRACKED_UMBRELLA_CHILD_MARKER } from "../../src/t3/service/untracked-child";
import { T3_ORIGIN } from "./helpers/constants";
import { createT3TestContext, type T3TestContext } from "./helpers/context";

const UMBRELLA_WORKTREE = "/work/bitig-umbrella";
const POST_JSON = { method: "POST", headers: { "Content-Type": "application/json" } } as const;

async function setupUmbrellaWithChild(context: T3TestContext) {
  const project = await context.createMappedBitigProject();
  const umbrella = await (
    await context.request("/api/tasks", {
      ...POST_JSON,
      body: JSON.stringify({ projectId: project.id, title: "Umbrella" }),
    })
  ).json<Task>();
  const child = await (
    await context.request("/api/tasks", {
      ...POST_JSON,
      body: JSON.stringify({ projectId: project.id, parentId: umbrella.id, title: "Child work" }),
    })
  ).json<Task>();
  await context.request(`/api/tasks/${umbrella.id}/t3-run`, { ...POST_JSON, body: JSON.stringify({}) });
  const umbrellaCode = formatTaskCode(project.key ?? "BIT", umbrella.number ?? 1);
  const childCode = formatTaskCode(project.key ?? "BIT", child.number ?? 1);
  return { umbrella, child, umbrellaCode, childCode };
}

function threadList(umbrellaCode: string, childCode: string, childGit: Record<string, string>) {
  return [
    {
      threadId: "thread-abc-123",
      projectId: "t3-proj-bitig",
      title: `${umbrellaCode} Umbrella`,
      link: `${T3_ORIGIN}/threads/thread-abc-123`,
      status: "running",
      updatedAt: "2026-11-02T21:40:00Z",
      worktreePath: UMBRELLA_WORKTREE,
      branch: `bitig/${umbrellaCode}`,
    },
    {
      threadId: "thread-raw-child",
      projectId: "t3-proj-bitig",
      title: `${childCode} Child work`,
      link: `${T3_ORIGIN}/threads/thread-raw-child`,
      status: "running",
      updatedAt: "2026-11-02T21:41:00Z",
      ...childGit,
    },
  ];
}

describe("T3 Code integration: untracked umbrella child launches (#BIT-440)", () => {
  it("attaches a raw-launched child with its own checkout and makes the umbrella wait", async () => {
    const context = await createT3TestContext();
    await context.connectT3Host();
    const { umbrella, child, umbrellaCode, childCode } = await setupUmbrellaWithChild(context);
    context.mockState.threadList = threadList(umbrellaCode, childCode, {
      worktreePath: "/work/bitig-child",
      branch: `bitig/${childCode}`,
    });

    expect((await context.request("/api/t3/runs")).status).toBe(200);

    const live = await (await context.request("/api/t3/runs")).json<{ runs: AgentRun[] }>();
    expect(live.runs.find((run) => run.taskId === child.id)).toMatchObject({
      threadId: "thread-raw-child",
      parentTaskId: umbrella.id,
    });
    const stored = await (await context.request(`/api/tasks/${child.id}`)).json<Task>();
    expect(stored.status).toBe("in_progress");
  });

  it("sets needsHuman once on the umbrella when the child shares the umbrella checkout", async () => {
    const context = await createT3TestContext();
    await context.connectT3Host();
    const { umbrella, child, umbrellaCode, childCode } = await setupUmbrellaWithChild(context);
    context.mockState.gitMetadata = { worktreePath: UMBRELLA_WORKTREE, branch: `bitig/${umbrellaCode}` };
    context.mockState.threadList = threadList(umbrellaCode, childCode, {
      worktreePath: UMBRELLA_WORKTREE,
      branch: `bitig/${umbrellaCode}`,
    });

    await context.request("/api/t3/runs");
    await context.request("/api/t3/runs");

    const stored = await (await context.request(`/api/tasks/${umbrella.id}`)).json<Task>();
    expect(stored.needsHuman).toContain(UNTRACKED_UMBRELLA_CHILD_MARKER);
    const comments = await (await context.request(`/api/tasks/${umbrella.id}/comments`)).json<{ body: string }[]>();
    expect(comments.filter((c) => c.body.includes(UNTRACKED_UMBRELLA_CHILD_MARKER))).toHaveLength(1);
    const live = await (await context.request("/api/t3/runs")).json<{ runs: AgentRun[] }>();
    expect(live.runs.some((run) => run.taskId === child.id)).toBe(false);
  });
});
