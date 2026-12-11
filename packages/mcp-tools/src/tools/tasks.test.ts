import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openHarness, type Harness } from "./harness";

describe("MCP task and project tools", () => {
  let harness: Harness;
  let storage: Harness["storage"];
  let client: Harness["client"];
  const approve: Harness["approve"] = (id) => harness.approve(id);

  beforeEach(async () => {
    harness = await openHarness();
    ({ storage, client } = harness);
  });

  afterEach(async () => {
    await harness.close();
  });

  it("records the conversation a task was drafted in (BIT-275)", async () => {
    const project = await storage.createProject({ name: "Drafts" });
    const result = await client.callTool({
      name: "add_task",
      arguments: { projectId: project.id, title: "Draft", sourceThreadId: "conversation-1" },
    });
    expect(result.isError).toBeFalsy();
    expect(await storage.getTasks()).toMatchObject([{ sourceThreadId: "conversation-1", pendingApproval: true }]);
  });

  it("lists tools and executes project and task lifecycles", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual([
      "list_projects",
      "create_project",
      "update_project",
      "delete_project",
      "list_tasks",
      "next_task",
      "get_task",
      "add_task",
      "update_task",
      "set_plan",
      "set_plan_step",
      "report_checks",
      "request_approval",
      "complete_task",
      "delete_task",
      "backfill_ticket_codes",
      "list_comments",
      "add_comment",
      "save_checkpoint",
      "resume_from_checkpoint",
      "delete_comment",
      "list_attachments",
      "get_attachment",
      "add_attachment",
      "delete_attachment",
      "list_webhooks",
      "create_webhook",
      "update_webhook",
      "delete_webhook",
      "report_t3_git_metadata",
      "report_child_merge",
      "sync_umbrella_from_base",
      "report_umbrella_base_sync",
      "start_t3_thread",
      "start_ready_children",
      "list_legacy_hierarchy_inventory",
      "list_run_levels",
      "suggest_run_profile",
      "plan_work_queue",
      "queue_tasks",
      "list_work_queues",
    ]);

    // Create project
    const createProjResult = await client.callTool({
      name: "create_project",
      arguments: { name: "Test Project", kind: "hobby" },
    });
    expect(createProjResult.isError).toBeFalsy();
    const projData = JSON.parse((createProjResult.content as { text: string }[])[0]?.text ?? "{}") as {
      id: string;
      bitig_file_content: string;
    };
    expect(projData.id).toBeDefined();
    expect(projData.bitig_file_content).toContain(`project_id: ${projData.id}`);

    // Add task
    const addTaskResult = await client.callTool({
      name: "add_task",
      arguments: {
        projectId: projData.id,
        title: "Test Task",
        priority: "high",
        dueDate: "2026-10-20",
      },
    });
    expect(addTaskResult.isError).toBeFalsy();
    const taskData = JSON.parse((addTaskResult.content as { text: string }[])[0]?.text ?? "{}") as {
      id: string;
      title: string;
      status: string;
    };
    expect(taskData.title).toBe("Test Task");
    expect(taskData.status).toBe("todo");
    await approve(taskData.id);

    // Complete task
    const completeResult = await client.callTool({
      name: "complete_task",
      arguments: { id: taskData.id },
    });
    expect(completeResult.isError).toBeFalsy();
    const completedData = JSON.parse((completeResult.content as { text: string }[])[0]?.text ?? "{}") as {
      status: string;
    };
    expect(completedData.status).toBe("done");

    // List tasks
    const listTasksResult = await client.callTool({
      name: "list_tasks",
      arguments: { projectId: projData.id },
    });
    const tasksList = JSON.parse((listTasksResult.content as { text: string }[])[0]?.text ?? "[]") as {
      id: string;
    }[];
    expect(tasksList).toHaveLength(1);

    // Delete task
    const delTaskResult = await client.callTool({
      name: "delete_task",
      arguments: { id: taskData.id },
    });
    expect(delTaskResult.isError).toBeFalsy();

    // Verify task is gone
    const getTaskResult = await client.callTool({
      name: "get_task",
      arguments: { id: taskData.id },
    });
    expect(getTaskResult.isError).toBe(true);
  });
});
