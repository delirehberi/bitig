import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openHarness, type Harness, type TaskResult } from "./harness";

describe("MCP task gates, codes and mentions", () => {
  let harness: Harness;
  let storage: Harness["storage"];
  const call: Harness["call"] = (name, args) => harness.call(name, args);
  const task: Harness["task"] = (name, args) => harness.task(name, args);
  const approve: Harness["approve"] = (id) => harness.approve(id);

  beforeEach(async () => {
    harness = await openHarness();
    ({ storage } = harness);
  });

  afterEach(async () => {
    await harness.close();
  });

  it.each(["in_progress", "done", "archived"])("refuses MCP task creation in %s", async (status) => {
    await call("create_project", { name: "Bitig", key: "BIT" });
    const result = await call("add_task", { projectId: "BIT", title: "Invalid initial status", status });
    expect(result.isError).toBe(true);
    expect(await storage.getTasks()).toEqual([]);
  });

  it("reapplies the agent approval gate after a task returns to Backlog", async () => {
    await call("create_project", { name: "Bitig", key: "BIT" });
    const created = await task("add_task", { projectId: "BIT", title: "Reconsider work", status: "todo" });
    await approve(created.id);
    await task("update_task", { id: created.id, status: "in_progress" });
    await storage.updateTask(created.id, { pendingApproval: true });
    const refused = await call("update_task", { id: created.id, status: "in_progress" });
    expect(refused.isError).toBe(true);
    expect(refused.data).toContain("awaiting human approval");
    expect((await call("complete_task", { id: created.id })).isError).toBe(true);
    expect(await storage.getTask(created.id)).toMatchObject({ status: "todo", pendingApproval: true });
  });

  it("creates tasks awaiting approval and refuses to start or complete them until a person approves", async () => {
    await call("create_project", { name: "Bitig", key: "BIT" });
    const created = (await call("add_task", { projectId: "BIT", title: "Agent idea" })).data as TaskResult & {
      pendingApproval?: true;
    };
    expect(created.pendingApproval).toBe(true);
    expect(created.status).toBe("todo");

    // An agent cannot opt out at creation or approve through update_task
    const optedOut = (await call("add_task", { projectId: "BIT", title: "Sneaky", pendingApproval: false })).data as {
      pendingApproval?: true;
    };
    expect(optedOut.pendingApproval).toBe(true);
    await call("update_task", { id: "BIT-1", pendingApproval: null });
    expect((await storage.getTask(created.id))?.pendingApproval).toBe(true);

    for (const status of ["in_progress", "done"]) {
      const refused = await call("update_task", { id: "BIT-1", status });
      expect(refused.isError).toBe(true);
      expect(refused.data).toContain("awaiting human approval");
    }
    const refusedComplete = await call("complete_task", { id: "BIT-1" });
    expect(refusedComplete.isError).toBe(true);
    expect(refusedComplete.data).toContain("awaiting human approval");
    expect((await storage.getTask(created.id))?.status).toBe("todo");

    // Edits other than starting or completing still work
    expect((await task("update_task", { id: "BIT-1", title: "Agent idea, refined" })).title).toBe(
      "Agent idea, refined",
    );

    const pending = (await call("list_tasks", { projectId: "BIT", pendingApproval: true })).data as TaskResult[];
    expect(pending.map((t) => t.code)).toEqual(["BIT-1", "BIT-2"]);

    await approve(created.id);
    const approvedList = (await call("list_tasks", { pendingApproval: false })).data as TaskResult[];
    expect(approvedList.map((t) => t.code)).toEqual(["BIT-1"]);
    expect((await task("update_task", { id: "BIT-1", status: "in_progress" })).status).toBe("in_progress");
    expect((await task("complete_task", { id: "BIT-1" })).status).toBe("done");
  });

  it("refuses to start or complete a blocked task until its dependencies are done or archived", async () => {
    const project = (await call("create_project", { name: "Bitig", key: "BIT" })).data as { id: string };
    const other = (await call("create_project", { name: "Other", key: "OTH" })).data as { id: string };
    // add_task does not take dependsOn yet, and its tasks need approval: set them up as a person would
    const first = await storage.saveTask({ projectId: project.id, title: "Schema" });
    const elsewhere = await storage.saveTask({ projectId: other.id, title: "Elsewhere" });
    const blocked = await storage.saveTask({
      projectId: project.id,
      title: "Signup",
      dependsOn: [first.id, elsewhere.id],
    });

    for (const status of ["in_progress", "done"]) {
      const refused = await call("update_task", { id: "BIT-2", status });
      expect(refused.isError).toBe(true);
      expect(refused.data).toContain("blocked by unfinished dependencies: BIT-1, OTH-1");
    }
    const refusedComplete = await call("complete_task", { id: "BIT-2" });
    expect(refusedComplete.isError).toBe(true);
    expect(refusedComplete.data).toContain("BIT-1, OTH-1");
    expect((await storage.getTask(blocked.id))?.status).toBe("todo");

    // Agents see why, and can find the tasks that are free to start
    expect(await task("get_task", { id: "BIT-2" })).toMatchObject({ blockedBy: ["BIT-1", "OTH-1"] });
    const blockedList = (await call("list_tasks", { blocked: true })).data as TaskResult[];
    expect(blockedList.map((t) => t.code)).toEqual(["BIT-2"]);
    expect(blockedList[0]).toMatchObject({ blockedBy: ["BIT-1", "OTH-1"] });
    const free = (await call("list_tasks", { projectId: "BIT", blocked: false })).data as TaskResult[];
    expect(free.map((t) => t.code)).toEqual(["BIT-1"]);
    expect(free[0]).not.toHaveProperty("blockedBy");

    // Other edits still work, and done or archived dependencies stop blocking
    expect((await task("update_task", { id: "BIT-2", title: "Signup flow" })).title).toBe("Signup flow");
    expect(await task("complete_task", { id: "BIT-1" })).not.toHaveProperty("blockedBy");
    expect(await task("get_task", { id: "BIT-2" })).toMatchObject({ blockedBy: ["OTH-1"] });
    await task("update_task", { id: "OTH-1", status: "archived" });
    const started = await task("update_task", { id: "BIT-2", status: "in_progress" });
    expect(started.status).toBe("in_progress");
    expect(started).not.toHaveProperty("blockedBy");
    expect((await task("complete_task", { id: "BIT-2" })).status).toBe("done");
  });

  it("sets dependencies by ticket code and reports the task as blocked", async () => {
    await call("create_project", { name: "Bitig" });
    const schema = await task("add_task", { projectId: "BIT", title: "Schema" });
    const signup = await task("add_task", { projectId: "BIT", title: "Signup", dependsOn: ["bit-1", schema.id] });
    expect(signup).toMatchObject({ dependsOn: [schema.id], blockedBy: ["BIT-1"] });
    await approve(signup.id);

    expect(await task("get_task", { id: "BIT-2" })).toMatchObject({
      dependsOn: [{ id: schema.id, code: "BIT-1", title: "Schema", status: "todo" }],
      dependents: [],
      blockedBy: ["BIT-1"],
    });
    expect(await task("get_task", { id: "BIT-1" })).toMatchObject({ dependents: [{ code: "BIT-2" }] });
    const refused = await call("update_task", { id: "BIT-2", status: "in_progress" });
    expect(refused.data).toContain("blocked by unfinished dependencies: BIT-1");

    // Clearing the dependencies in the same call lets the task start
    expect(await task("update_task", { id: "BIT-2", status: "in_progress", dependsOn: [] })).not.toHaveProperty(
      "dependsOn",
    );
    // and setting an unfinished one in the same call is refused
    const third = await task("add_task", { projectId: "BIT", title: "Launch" });
    await approve(third.id);
    const blockedStart = await call("update_task", { id: "BIT-3", status: "in_progress", dependsOn: ["BIT-1"] });
    expect(blockedStart.data).toContain("blocked by unfinished dependencies: BIT-1");
    expect(await task("update_task", { id: "BIT-3", dependsOn: null })).not.toHaveProperty("dependsOn");

    // Creating a task already started or done behind an unfinished dependency is refused
    const created = await call("add_task", { projectId: "BIT", title: "Docs", status: "done", dependsOn: ["BIT-1"] });
    expect(created.isError).toBe(true);
    expect(created.data).toContain("todo");
    expect((await call("add_task", { projectId: "BIT", title: "Docs", dependsOn: ["BIT-99"] })).isError).toBe(true);
  });

  it("names tasks by ticket code and accepts codes and keys in place of IDs", async () => {
    const project = (await call("create_project", { name: "Bitig" })).data as { id: string; key: string };
    expect(project.key).toBe("BIT");

    const first = await task("add_task", { projectId: "bit", title: "One" });
    const second = await task("add_task", { projectId: project.id, title: "Two" });
    expect([first.code, second.code]).toEqual(["BIT-1", "BIT-2"]);

    expect((await task("get_task", { id: "bit-2" })).id).toBe(second.id);
    expect((await task("update_task", { id: "BIT-1", title: "Uno" })).title).toBe("Uno");
    await approve(first.id);
    expect((await task("complete_task", { id: "BIT-1" })).status).toBe("done");
    const listed = (await call("list_tasks", { projectId: "BIT" })).data as TaskResult[];
    expect(listed.map((t) => t.code)).toEqual(["BIT-1", "BIT-2"]);

    const renamed = (await call("update_project", { id: project.id, key: "bt" })).data as { key: string };
    expect(renamed.key).toBe("BT");
    expect((await task("get_task", { id: "BT-2" })).code).toBe("BT-2");

    const missing = await call("get_task", { id: "BIT-2" });
    expect(missing.isError).toBe(true);
    expect(missing.data).toContain("NOT_FOUND");
    expect((await call("get_task", { id: "nonsense" })).isError).toBe(true);

    const deleted = (await call("delete_task", { id: "BT-2" })).data as { deletedTaskId: string };
    expect(deleted.deletedTaskId).toBe(second.id);
  });

  it("reports the tasks a task mentions and the tasks that mention it", async () => {
    await call("create_project", { name: "Bitig" });
    const schema = await task("add_task", { projectId: "BIT", title: "Schema" });
    await task("add_task", { projectId: "BIT", title: "Signup", description: "After #BIT-1" });
    await task("add_task", {
      projectId: "BIT",
      title: "Launch",
      checklist: [{ text: "Wait for #BIT-2", done: false }],
    });
    await call("add_comment", { taskId: "BIT-1", body: "See #BIT-3 for rollout" });

    expect(await task("get_task", { id: "BIT-2" })).toMatchObject({
      mentions: [{ id: schema.id, code: "BIT-1", title: "Schema", status: "todo" }],
      mentionedIn: [{ code: "BIT-3", title: "Launch", status: "todo" }],
    });
    expect(await task("get_task", { id: "BIT-1" })).toMatchObject({
      mentions: [{ code: "BIT-3" }],
      mentionedIn: [{ code: "BIT-2" }],
    });
  });

  it("backfills codes for projects and tasks created before them", async () => {
    await storage.importProject({
      version: 1,
      exportedAt: "2026-01-01T00:00:00.000Z",
      project: {
        id: "01940000-0000-7000-8000-0000000000a1",
        name: "Legacy",
        description: "",
        kind: "hobby",
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      tasks: [
        {
          id: "01940000-0000-7000-8000-0000000000a2",
          projectId: "01940000-0000-7000-8000-0000000000a1",
          title: "Old",
          description: "",
          status: "todo",
          isPublic: false,
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    });

    expect((await call("backfill_ticket_codes", {})).data).toEqual({ keyedProjects: 1, numberedTasks: 1 });
    expect(((await call("list_tasks", {})).data as TaskResult[]).map((t) => t.code)).toEqual(["LEG-1"]);
    expect((await call("backfill_ticket_codes", {})).data).toEqual({ keyedProjects: 0, numberedTasks: 0 });
  });
});
