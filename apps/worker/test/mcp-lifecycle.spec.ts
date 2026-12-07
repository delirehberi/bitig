import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { TEST_AUTH_HEADER } from "./constants";
import { resetD1Schema } from "./helpers/d1-migrations";
import { BASE_URL, createMcpClient, toolJson, toolText } from "./helpers/mcp-client";

describe("Remote MCP Protocol & Tool Execution", () => {
  let activeClient: Client | undefined;

  beforeEach(async () => {
    await resetD1Schema(env.DB);
  });

  afterEach(async () => {
    if (activeClient) {
      try {
        await activeClient.close();
      } catch {
        // ignore error on close
      }
      activeClient = undefined;
    }
  });

  it("executes the full project and task lifecycle over Streamable HTTP", async () => {
    const { client, transport } = createMcpClient();
    activeClient = client;
    await client.connect(transport);

    // 1. Create a project
    const createProjectRes = await client.callTool({
      name: "create_project",
      arguments: {
        name: "Remote Project",
        description: "Testing remote MCP",
        kind: "open_source",
      },
    });
    expect(createProjectRes.isError).toBeFalsy();

    const project = toolJson(createProjectRes) as {
      id: string;
      name: string;
      kind: string;
      bitig_file_content: string;
    };
    expect(project.name).toBe("Remote Project");
    expect(project.kind).toBe("open_source");
    expect(project.bitig_file_content).toContain(project.id);

    // 1b. Update the project
    const updateProjectRes = await client.callTool({
      name: "update_project",
      arguments: {
        id: project.id,
        name: "Remote Project Renamed",
        description: "Updated over remote MCP",
        kind: "paid",
      },
    });
    expect(updateProjectRes.isError).toBeFalsy();
    const updatedProject = toolJson(updateProjectRes) as {
      id: string;
      name: string;
      description: string;
      kind: string;
    };
    expect(updatedProject).toMatchObject({
      id: project.id,
      name: "Remote Project Renamed",
      description: "Updated over remote MCP",
      kind: "paid",
    });

    // 2. List projects
    const listProjectsRes = await client.callTool({
      name: "list_projects",
      arguments: {},
    });
    expect(listProjectsRes.isError).toBeFalsy();
    const projectsList = toolJson(listProjectsRes, "[]") as {
      id: string;
      name: string;
    }[];
    expect(projectsList.find((p) => p.id === project.id)?.name).toBe("Remote Project Renamed");

    // 3. Add a task
    const addTaskRes = await client.callTool({
      name: "add_task",
      arguments: {
        projectId: project.id,
        title: "Remote Task 1",
        description: "Remote task description",
        priority: "high",
        dueDate: "2026-11-01",
      },
    });
    expect(addTaskRes.isError).toBeFalsy();
    const task = toolJson(addTaskRes) as {
      id: string;
      title: string;
      status: string;
      priority: string;
      createdBy?: string;
      updatedBy?: string;
      activity?: { action: string; actor: string; toStatus?: string }[];
    };
    expect(task.title).toBe("Remote Task 1");
    expect(task.status).toBe("todo");
    expect(task.priority).toBe("high");
    expect(task.createdBy).toBe("mcp-test-client");
    expect(task.updatedBy).toBe("mcp-test-client");
    expect(task.activity).toEqual([
      expect.objectContaining({ action: "created", actor: "mcp-test-client", toStatus: "todo" }),
    ]);

    // 4. Get task
    const getTaskRes = await client.callTool({
      name: "get_task",
      arguments: { id: task.id },
    });
    expect(getTaskRes.isError).toBeFalsy();
    const retrievedTask = toolJson(getTaskRes) as {
      id: string;
      title: string;
    };
    expect(retrievedTask.id).toBe(task.id);

    // 5. List tasks filtered by projectId
    const listTasksRes = await client.callTool({
      name: "list_tasks",
      arguments: { projectId: project.id },
    });
    expect(listTasksRes.isError).toBeFalsy();
    const tasksList = toolJson(listTasksRes, "[]") as {
      id: string;
    }[];
    expect(tasksList.some((t) => t.id === task.id)).toBe(true);

    // 6. Agents cannot complete or start_t3_thread on a task a person has not approved; a person approves it over REST
    expect((task as { pendingApproval?: true }).pendingApproval).toBe(true);
    const refusedStartT3Res = await client.callTool({
      name: "start_t3_thread",
      arguments: { taskId: task.id },
    });
    expect(refusedStartT3Res.isError).toBe(true);
    expect(toolText(refusedStartT3Res)).toContain("awaiting human approval");
    const refusedCompleteRes = await client.callTool({
      name: "complete_task",
      arguments: { id: task.id },
    });
    expect(refusedCompleteRes.isError).toBe(true);
    expect(toolText(refusedCompleteRes)).toContain("awaiting human approval");
    const approveRes = await exports.default.fetch(
      new Request(`${BASE_URL}/api/tasks/${task.id}`, {
        method: "PATCH",
        headers: { Authorization: TEST_AUTH_HEADER, "Content-Type": "application/json" },
        body: JSON.stringify({ pendingApproval: null }),
      }),
    );
    expect(approveRes.status).toBe(200);
    expect(await approveRes.json()).not.toHaveProperty("pendingApproval");

    const nextTaskRes = await client.callTool({
      name: "next_task",
      arguments: { projectId: project.id },
    });
    expect(nextTaskRes.isError).toBeFalsy();
    const nextTask = toolJson(nextTaskRes);
    expect(nextTask).toMatchObject({
      primary: { id: task.id, gates: { pendingApproval: false, blocked: false, needsHuman: false } },
      counts: { actionableTodo: 1 },
      context: { checkpoint: null },
    });

    // 7. Complete task
    const completeTaskRes = await client.callTool({
      name: "complete_task",
      arguments: { id: task.id },
    });
    expect(completeTaskRes.isError).toBeFalsy();
    const completedTask = toolJson(completeTaskRes) as {
      status: string;
      completedBy?: string;
      updatedBy?: string;
      activity?: { action: string; actor: string; fromStatus?: string; toStatus?: string }[];
    };
    expect(completedTask.status).toBe("done");
    expect(completedTask.completedBy).toBe("mcp-test-client");
    expect(completedTask.updatedBy).toBe("mcp-test-client");
    expect(completedTask.activity).toHaveLength(2);
    expect(completedTask.activity?.[1]).toMatchObject({
      action: "completed",
      actor: "mcp-test-client",
      fromStatus: "todo",
      toStatus: "done",
    });

    // 8. Update task
    const updateTaskRes = await client.callTool({
      name: "update_task",
      arguments: {
        id: task.id,
        title: "Updated Remote Task Title",
        needsHuman: "Confirm the deploy window",
      },
    });
    expect(updateTaskRes.isError).toBeFalsy();
    const updatedTask = toolJson(updateTaskRes) as {
      title: string;
      needsHuman?: string;
    };
    expect(updatedTask.title).toBe("Updated Remote Task Title");
    expect(updatedTask.needsHuman).toBe("Confirm the deploy window");

    // 8b. Archive prerequisite and verify resume_from_checkpoint on a dependent task treats archived as satisfied (blocked: false)
    const addDependentRes = await client.callTool({
      name: "add_task",
      arguments: {
        projectId: project.id,
        title: "Dependent Remote Task",
        dependsOn: [task.id],
        needsHuman: "Verify prerequisite gate",
      },
    });
    expect(addDependentRes.isError).toBeFalsy();
    const dependentTask = toolJson(addDependentRes) as {
      id: string;
    };

    const resumeDoneDepRes = await client.callTool({
      name: "resume_from_checkpoint",
      arguments: { taskId: dependentTask.id },
    });
    expect(resumeDoneDepRes.isError).toBeFalsy();
    expect(toolJson(resumeDoneDepRes)).toMatchObject({
      gates: {
        pendingApproval: true,
        needsHuman: "Verify prerequisite gate",
        dependencies: [{ id: task.id, status: "done", blocked: false }],
      },
    });

    const archivePrereqRes = await client.callTool({
      name: "update_task",
      arguments: { id: task.id, status: "archived" },
    });
    expect(archivePrereqRes.isError).toBeFalsy();

    const resumeArchivedDepRes = await client.callTool({
      name: "resume_from_checkpoint",
      arguments: { taskId: dependentTask.id },
    });
    expect(resumeArchivedDepRes.isError).toBeFalsy();
    expect(toolJson(resumeArchivedDepRes)).toMatchObject({
      gates: {
        pendingApproval: true,
        needsHuman: "Verify prerequisite gate",
        dependencies: [{ id: task.id, status: "archived", blocked: false }],
      },
    });

    await client.callTool({
      name: "delete_task",
      arguments: { id: dependentTask.id },
    });

    // 9. Delete task
    const deleteTaskRes = await client.callTool({
      name: "delete_task",
      arguments: { id: task.id },
    });
    expect(deleteTaskRes.isError).toBeFalsy();

    // Verify task is deleted
    const getDeletedTaskRes = await client.callTool({
      name: "get_task",
      arguments: { id: task.id },
    });
    expect(getDeletedTaskRes.isError).toBe(true);

    // 10. Delete project
    const deleteProjectRes = await client.callTool({
      name: "delete_project",
      arguments: { id: project.id },
    });
    expect(deleteProjectRes.isError).toBeFalsy();
  });
});
