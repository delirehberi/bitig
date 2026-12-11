import { env } from "cloudflare:workers";
import {
  DEFAULT_ORGANISATION_ID,
  ROLE_TEMPLATE_SEEDS,
  type Project,
  type ProjectT3Thread,
  type ProjectT3ThreadMessagesResponse,
  type Task,
} from "@bitig/core";
import { T3D1Store } from "@bitig/storage-d1";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { runStatements } from "../helpers/d1-migrations";
import orgRoleRoutingMigration from "../../../../packages/storage-d1/migrations/0049_uneven_jetstream.sql?raw";
import { createT3TestContext, type T3TestContext } from "./helpers/context";

const { listOrgRolesMock } = vi.hoisted(() => ({ listOrgRolesMock: vi.fn() }));
// The T3 test schema has no role templates table, so role lookups are stubbed for the routing cases.
vi.mock("../../src/org-roles", () => ({ listOrgRoles: listOrgRolesMock }));

const JSON_HEADERS = { "Content-Type": "application/json" };
const ROLE_ROUTER_AUTHOR = "role-router";
const THREAD_PATH = "thread-plan";

interface CommentBody {
  readonly author: string;
  readonly body: string;
}
/** An umbrella that waits on nine tasks, each depending on the one before it. */
const STEPS = Array.from({ length: 9 }, (_, index) => ({
  key: `step-${String(index + 1)}`,
  title: `Step ${String(index + 1)}`,
  description: "x".repeat(3_000),
  parent: "umbrella",
  dependsOn: index === 0 ? [] : [`step-${String(index)}`],
  runProfile: { level: "cheap", touches: [`src/step-${String(index + 1)}/**`], parallelSafe: true },
}));
const PLAN = [{ key: "umbrella", title: "Umbrella", dependsOn: STEPS.map((step) => step.key) }, ...STEPS];

describe("T3 Code integration: drafts from a planning conversation (BIT-395)", () => {
  let context: T3TestContext;
  let project: Project;

  beforeEach(async () => {
    context = await createT3TestContext();
    await context.connectT3Host();
    project = await context.createMappedBitigProject();
    context.mockState.launchThreadId = THREAD_PATH;
    await post("", { prompt: "Plan the release", mode: "planning" });
  });

  function post(path: string, body: unknown): Promise<Response> {
    return context.request(`/api/t3/projects/${project.id}/threads${path}`, {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  }

  async function readThread(afterPosition?: number): Promise<ProjectT3Thread> {
    const query = afterPosition === undefined ? "" : `?after=${String(afterPosition)}`;
    const response = await context.request(`/api/t3/projects/${project.id}/threads/${THREAD_PATH}/messages${query}`);
    return (await response.json<ProjectT3ThreadMessagesResponse>()).thread;
  }

  /** Presses Distill and ends the agent's turn with `reply`. */
  async function distill(reply: (requestedAt: string) => string, archive = false): Promise<void> {
    const response = await post(`/${THREAD_PATH}/distill`, { archive });
    const { distillRequestedAt } = await response.json<ProjectT3Thread>();
    if (!distillRequestedAt) throw new Error("Expected a pending distillation");
    context.mockState.threadStatus = "completed";
    context.mockState.recentRunStatus = "completed";
    context.mockState.threadItems = [
      { position: 0, type: "user_message", text: `Distill ${distillRequestedAt}`, status: "completed" },
      { position: 1, type: "assistant_message", text: reply(distillRequestedAt), status: "completed" },
    ];
  }

  function planReply(tasks: unknown) {
    return (requestedAt: string) =>
      `\`\`\`json\n${JSON.stringify({ requestedAt, summary: "Ship it.", decisions: [], openQuestions: [], tasks })}\n\`\`\``;
  }

  async function listTasks(): Promise<Task[]> {
    return (await context.request(`/api/tasks?projectId=${project.id}`)).json<Task[]>();
  }

  it("creates a ten-task plan once, however often and concurrently Create drafts is sent", async () => {
    await distill(planReply(PLAN));
    // The browser has already paged past the reply, and the plan is longer than a displayed message.
    const { taskProposal, distilledAt, id } = await readThread(1);
    expect(taskProposal?.tasks).toHaveLength(10);
    expect(await listTasks()).toEqual([]);

    const create = () => post(`/${THREAD_PATH}/task-drafts`, { distilledAt });
    const responses = [...(await Promise.all([create(), create(), create()])), await create()];
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);

    const tasks = await listTasks();
    const byTitle = new Map(tasks.map((task) => [task.title, task]));
    expect(tasks).toHaveLength(10);
    expect(tasks.every((task) => task.pendingApproval === true && task.sourceThreadId === id)).toBe(true);
    expect(tasks.map((task) => task.number).sort((a = 0, b = 0) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(byTitle.get("Umbrella")?.dependsOn).toHaveLength(9);
    const second = byTitle.get("Step 2");
    expect(second).toMatchObject({
      parentId: byTitle.get("Umbrella")?.id,
      dependsOn: [byTitle.get("Step 1")?.id],
    });
    expect(await new T3D1Store(env.DB).getTaskRunProfile(second?.id ?? "")).toMatchObject({
      level: "cheap",
      touches: ["src/step-2/**"],
      source: "agent",
    });

    // Distilling again with the same ideas proposes nothing new.
    await distill(planReply(PLAN));
    expect((await readThread()).taskProposal).toEqual({ tasks: [] });
  });

  it("leaves nothing behind when creation fails, and a retry creates the whole plan", async () => {
    await distill(planReply(PLAN));
    const { distilledAt } = await readThread();
    await env.DB.prepare(
      "CREATE TRIGGER fail_step BEFORE INSERT ON tasks WHEN NEW.title = 'Step 5' BEGIN SELECT RAISE(ABORT, 'boom'); END",
    ).run();
    const failed = await post(`/${THREAD_PATH}/task-drafts`, { distilledAt });
    await env.DB.prepare("DROP TRIGGER fail_step").run();
    expect(failed.status).toBe(500);
    expect(await listTasks()).toEqual([]);

    expect((await post(`/${THREAD_PATH}/task-drafts`, { distilledAt })).status).toBe(200);
    expect(await listTasks()).toHaveLength(10);
  });

  it("refuses a proposal the person has not reviewed", async () => {
    await distill(planReply(PLAN));
    await readThread();

    expect((await post(`/${THREAD_PATH}/task-drafts`, { distilledAt: "2020-01-01T00:00:00.000Z" })).status).toBe(400);
    expect(await listTasks()).toEqual([]);
  });

  it("archives only after the proposed tasks were created", async () => {
    await distill(planReply(PLAN), true);
    const reviewed = await readThread();
    expect(reviewed.archivedAt).toBeUndefined();

    const created = await (
      await post(`/${THREAD_PATH}/task-drafts`, { distilledAt: reviewed.distilledAt })
    ).json<ProjectT3Thread>();
    expect(created.archivedAt).toBeDefined();
    expect(created.taskProposal?.createdAt).toBeDefined();
  });

  it("stops waiting and says so when the turn ends without a readable reply", async () => {
    await distill(() => "I could not do that.");
    const thread = await readThread();

    expect(thread.distillRequestedAt).toBeUndefined();
    expect(thread.taskProposal?.error).toContain("Press Distill to try again");
  });

  describe("role routing (BIT-424)", () => {
    const ROUTING_PATH = `/api/orgs/${DEFAULT_ORGANISATION_ID}/role-routing`;
    const ROUTED_TASKS = [
      { key: "ui", title: "Fix the button", description: "Tidy the form.", labels: ["frontend"] },
      { key: "notes", title: "Write notes", description: "Summarise the release." },
    ];

    beforeEach(async () => {
      await env.DB.prepare("DROP TABLE IF EXISTS org_role_routing").run();
      await runStatements(env.DB, orgRoleRoutingMigration);
      listOrgRolesMock.mockResolvedValue([
        {
          templateId: templateIdFor("project-manager"),
          slug: "project-manager",
          content: { name: "Project Manager", description: "Plans work.", capabilities: ["planning"] },
        },
        {
          templateId: templateIdFor("junior-web-developer"),
          slug: "junior-web-developer",
          content: { name: "Junior Web Developer", description: "Edits code.", capabilities: ["code-edit"] },
        },
      ]);
    });

    function templateIdFor(slug: string): string {
      const seed = ROLE_TEMPLATE_SEEDS.find((candidate) => candidate.slug === slug);
      if (!seed) throw new Error(`no seeded role ${slug}`);
      return seed.id;
    }

    async function saveRouting(rules: unknown[]): Promise<void> {
      const response = await context.request(ROUTING_PATH, {
        method: "PUT",
        headers: JSON_HEADERS,
        body: JSON.stringify({ rules, confidenceThreshold: 0.6 }),
      });
      expect(response.status).toBe(200);
    }

    async function createDrafts(): Promise<void> {
      const { distilledAt } = await readThread();
      expect((await post(`/${THREAD_PATH}/task-drafts`, { distilledAt })).status).toBe(200);
    }

    async function routingCommentsOf(taskId: string): Promise<string[]> {
      const comments = await (await context.request(`/api/tasks/${taskId}/comments`)).json<CommentBody[]>();
      return comments.filter((comment) => comment.author === ROLE_ROUTER_AUTHOR).map((comment) => comment.body);
    }

    it("gives each draft the role routing picks, with the same comment add_task writes", async () => {
      await saveRouting([{ label: "Frontend", roleSlug: "junior-web-developer" }]);
      await distill(planReply(ROUTED_TASKS));

      await createDrafts();

      const byTitle = new Map((await listTasks()).map((task) => [task.title, task]));
      const routed = byTitle.get("Fix the button");
      const fallback = byTitle.get("Write notes");
      expect(routed?.roleId).toBe(templateIdFor("junior-web-developer"));
      expect(await routingCommentsOf(routed?.id ?? "")).toEqual([
        expect.stringContaining("Role routing assigned `junior-web-developer` by rule"),
      ]);
      // No AI router is configured, so the unmatched draft falls back to the project manager and says so.
      expect(fallback?.roleId).toBe(templateIdFor("project-manager"));
      expect(await routingCommentsOf(fallback?.id ?? "")).toEqual([expect.stringContaining("router disabled")]);
    });

    it("leaves drafts without a role or routing comment when routing was never turned on", async () => {
      await distill(planReply(ROUTED_TASKS));

      await createDrafts();

      const tasks = await listTasks();
      expect(tasks).toHaveLength(2);
      expect(tasks.map((task) => task.roleId)).toEqual([undefined, undefined]);
      expect(await routingCommentsOf(tasks[0]?.id ?? "")).toEqual([]);
    });

    it("adds no second routing comment when Create drafts is sent again", async () => {
      await saveRouting([{ label: "Frontend", roleSlug: "junior-web-developer" }]);
      await distill(planReply(ROUTED_TASKS));
      await createDrafts();
      const { distilledAt } = await readThread();

      expect((await post(`/${THREAD_PATH}/task-drafts`, { distilledAt })).status).toBe(200);

      const routed = (await listTasks()).find((task) => task.title === "Fix the button");
      expect(await routingCommentsOf(routed?.id ?? "")).toHaveLength(1);
    });
  });
});
