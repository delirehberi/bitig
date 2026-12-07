import { InMemoryStorage, type ReportChecksInput, type RunMilestoneDetail } from "@bitig/core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerBitigTools, type RegisterBitigToolsOptions } from "./register";

describe("run timeline sources (BIT-285)", () => {
  let storage: InMemoryStorage;
  let server: McpServer;
  let client: Client;
  let recorded: RunMilestoneDetail[];
  let checks: ReportChecksInput[];
  let taskId: string;

  async function connect(options: RegisterBitigToolsOptions) {
    server = new McpServer({ name: "bitig-test", version: "1.0.0" });
    registerBitigTools(server, storage, options);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "client-test", version: "1.0.0" }, { capabilities: {} });
    await client.connect(clientTransport);
  }

  beforeEach(async () => {
    storage = new InMemoryStorage();
    recorded = [];
    checks = [];
    const project = await storage.createProject({ name: "Bitig" });
    taskId = (await storage.saveTask({ projectId: project.id, title: "Run" })).id;
  });

  afterEach(async () => {
    await client.close();
    await server.close();
  });

  it("reports plan writes, plan edits, finished steps, checkpoints and blockers, and nothing for other edits", async () => {
    await connect({
      recordRunMilestones: (_taskId, details) => {
        recorded.push(...details);
        return Promise.resolve();
      },
    });
    const call = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });

    await call("set_plan", { task: taskId, steps: ["First"] });
    await call("set_plan_step", { task: taskId, index: 1, status: "doing" });
    await call("update_task", { id: taskId, title: "Renamed" });
    await call("add_comment", { taskId, body: "narration" });
    await call("update_task", {
      id: taskId,
      checklist: [
        { text: "First", done: true },
        { text: "Second", done: false },
      ],
    });
    const saved = await call("save_checkpoint", {
      taskId,
      stepIndex: 0,
      status: "IN_PROGRESS",
      stateSnapshot: { summary: "Halfway", modifiedArtifacts: [], decisionsMade: [], nextStepInstructions: "Go on" },
    });
    expect(saved.isError).not.toBe(true);
    await call("update_task", { id: taskId, needsHuman: "Which database?" });

    expect(recorded).toEqual([
      { kind: "plan_set", steps: ["First"] },
      { kind: "plan_changed", steps: ["First", "Second"] },
      { kind: "step_done", index: 1, total: 2, text: "First" },
      expect.objectContaining({ kind: "checkpoint", summary: "Halfway" }),
      { kind: "blocked", reason: "Which database?" },
    ]);
  });

  it("passes a check result on, and refuses it on a server without run timelines", async () => {
    await connect({
      reportChecks: (input) => {
        checks.push(input);
        return Promise.reject(new Error("stored elsewhere"));
      },
    });
    const args = { task: taskId, command: "make check", status: "passed", summary: "640 passed" };
    await client.callTool({ name: "report_checks", arguments: args });
    expect(checks).toEqual([args]);

    await client.close();
    await server.close();
    await connect({});
    const refused = await client.callTool({ name: "report_checks", arguments: args });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("not configured");
  });
});
