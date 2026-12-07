import { promises as fs } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { MarkdownStorage } from "@bitig/storage-markdown";
import { NodeFileSystem } from "@bitig/storage-markdown/node";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runCli } from "./main";

describe("CLI main commands", () => {
  let tempDir: string;
  let dataDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "bitig-cli-test-"));
    dataDir = path.join(tempDir, "data");
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  const exec = async (args: string[]) => {
    const fullArgs = ["node", "bitig", "--data-dir", dataDir, ...args];
    return runCli(fullArgs);
  };

  it("prints paths with --data-dir flag override", async () => {
    const code = await exec(["paths", "--json"]);
    expect(code).toBe(0);
  });

  it("addresses projects by key and tasks by ticket code", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await exec(["projects", "create", "Bitig", "--key", "bt"])).toBe(0);
      expect(await exec(["tasks", "add", "First", "-p", "BT"])).toBe(0);
      expect(await exec(["tasks", "add", "Second", "-p", "bt"])).toBe(0);
      expect(await exec(["tasks", "update", "bt-1", "-t", "Uno"])).toBe(0);
      expect(await exec(["tasks", "done", "BT-2"])).toBe(0);
      expect(await exec(["tasks", "item", "add", "BT-2", "Check"])).toBe(0);

      log.mockClear();
      expect(await exec(["tasks", "list", "-p", "BT", "--json"])).toBe(0);
      const listed = JSON.parse(String(log.mock.calls[0]?.[0])) as { code: string; title: string; status: string }[];
      expect(listed.map((t) => [t.code, t.title, t.status])).toEqual([
        ["BT-1", "Uno", "todo"],
        ["BT-2", "Second", "done"],
      ]);

      expect(await exec(["tasks", "comment", "add", "BT-1", "Which key?", "--agent", "--author", "claude"])).toBe(0);
      expect(await exec(["tasks", "comment", "add", "BT-1", "The staging one."])).toBe(0);
      expect(await exec(["tasks", "comment", "add", "BT-1", "   "])).not.toBe(0);
      log.mockClear();
      expect(await exec(["tasks", "comment", "list", "bt-1", "--json"])).toBe(0);
      const comments = JSON.parse(String(log.mock.calls[0]?.[0])) as { id: string; body: string; authorType: string }[];
      expect(comments.map((c) => [c.body, c.authorType])).toEqual([
        ["Which key?", "agent"],
        ["The staging one.", "human"],
      ]);
      expect(await exec(["tasks", "comment", "delete", comments[0]?.id ?? ""])).toBe(0);
      log.mockClear();
      expect(await exec(["tasks", "show", "BT-1", "--json"])).toBe(0);
      const shown = JSON.parse(String(log.mock.calls[0]?.[0])) as { comments: { body: string }[] };
      expect(shown.comments.map((c) => c.body)).toEqual(["The staging one."]);

      expect(await exec(["tasks", "delete", "BT-1"])).toBe(0);
      expect(await exec(["tasks", "show", "BT-1"])).not.toBe(0);
      expect(await exec(["tasks", "backfill-codes"])).toBe(0);
    } finally {
      log.mockRestore();
    }
  });

  it("sets dependencies by ticket code and shows the task as blocked", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await exec(["projects", "create", "Bitig", "--key", "BIT"])).toBe(0);
      expect(await exec(["tasks", "add", "Schema", "-p", "BIT"])).toBe(0);
      expect(await exec(["tasks", "add", "API", "-p", "BIT"])).toBe(0);
      expect(await exec(["tasks", "add", "Signup", "-p", "BIT", "--depends-on", "BIT-1, bit-2"])).toBe(0);
      expect(await exec(["tasks", "add", "Docs", "-p", "BIT", "-s", "done", "--depends-on", "BIT-1"])).not.toBe(0);

      log.mockClear();
      expect(await exec(["tasks", "show", "BIT-3", "--json"])).toBe(0);
      const shown = JSON.parse(String(log.mock.calls[0]?.[0])) as {
        dependsOn: { code: string }[];
        blockedBy: string[];
      };
      expect(shown.dependsOn.map((t) => t.code)).toEqual(["BIT-1", "BIT-2"]);
      expect(shown.blockedBy).toEqual(["BIT-1", "BIT-2"]);

      log.mockClear();
      expect(await exec(["tasks", "show", "BIT-1"])).toBe(0);
      expect(String(log.mock.calls[0]?.[0])).toContain("Blocks:\nBIT-3 Signup (todo)");
      log.mockClear();
      expect(await exec(["tasks", "list", "-p", "BIT", "--json"])).toBe(0);
      const listed = JSON.parse(String(log.mock.calls[0]?.[0])) as { code: string; blockedBy?: string[] }[];
      expect(listed.map((t) => [t.code, t.blockedBy])).toEqual([
        ["BIT-1", undefined],
        ["BIT-2", undefined],
        ["BIT-3", ["BIT-1", "BIT-2"]],
      ]);

      expect(await exec(["tasks", "update", "BIT-3", "-s", "in_progress"])).not.toBe(0);
      expect(await exec(["tasks", "update", "BIT-3", "--depends-on", "BIT-2", "--clear-depends-on"])).not.toBe(0);
      expect(await exec(["tasks", "done", "BIT-1"])).toBe(0);
      expect(await exec(["tasks", "update", "BIT-3", "--depends-on", "BIT-1", "-s", "in_progress"])).toBe(0);
      expect(await exec(["tasks", "update", "BIT-3", "--clear-depends-on"])).toBe(0);
      log.mockClear();
      expect(await exec(["tasks", "show", "BIT-3", "--json"])).toBe(0);
      expect(JSON.parse(String(log.mock.calls[0]?.[0]))).toMatchObject({ status: "in_progress", dependsOn: [] });
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it("runs project creation, listing and task lifecycle", async () => {
    // 1. Create project
    let code = await exec(["projects", "create", "Work Project", "-k", "paid"]);
    expect(code).toBe(0);

    // 2. List projects
    code = await exec(["projects", "list"]);
    expect(code).toBe(0);

    // 3. Find created project ID from dataDir
    const entries = await fs.readdir(dataDir);
    const projectId = entries.find((e) => !e.startsWith("."));
    expect(projectId).toBeDefined();
    if (projectId === undefined) throw new Error("Expected project ID");

    // 4. Add task to project
    code = await exec(["tasks", "add", "Important Task", "-p", projectId, "--priority", "urgent"]);
    expect(code).toBe(0);

    // 5. List tasks
    code = await exec(["tasks", "list", "-p", projectId]);
    expect(code).toBe(0);

    // 6. Find task ID
    const taskFiles = await fs.readdir(path.join(dataDir, projectId));
    const taskFile = taskFiles.find((f) => f.endsWith(".md"));
    expect(taskFile).toBeDefined();
    if (taskFile === undefined) throw new Error("Expected task file");
    const taskId = taskFile.replace(".md", "");

    // 7. Build and edit a checklist
    for (const args of [
      ["tasks", "item", "add", taskId, "Write"],
      ["tasks", "item", "add", taskId, "Review"],
      ["tasks", "item", "add", taskId, "Ship"],
      ["tasks", "item", "check", taskId, "1"],
      ["tasks", "item", "rename", taskId, "2", "Review twice"],
      ["tasks", "item", "move", taskId, "3", "1"],
      ["tasks", "item", "remove", taskId, "3"],
    ]) {
      expect(await exec(args)).toBe(0);
    }
    const taskText = await fs.readFile(path.join(dataDir, projectId, taskFile), "utf8");
    expect(taskText).toContain("checklist:");
    const reader = new MarkdownStorage({ fs: new NodeFileSystem({ rootDir: dataDir }) });
    expect((await reader.getTask(taskId))?.checklist).toEqual([
      { text: "Ship", done: false },
      { text: "Write", done: true, completedAt: expect.any(String) as unknown as string },
    ]);
    // A position past the end fails without changing anything
    expect(await exec(["tasks", "item", "check", taskId, "9"])).not.toBe(0);

    // 7b. Flag the task as needing a human, then clear it
    expect(await exec(["tasks", "update", taskId, "--needs-human", "Approve the budget"])).toBe(0);
    expect((await reader.getTask(taskId))?.needsHuman).toBe("Approve the budget");
    expect(await exec(["tasks", "list", "-p", projectId, "--needs-human"])).toBe(0);
    expect(await exec(["tasks", "update", taskId, "--needs-human", "x", "--clear-needs-human"])).not.toBe(0);
    expect(await exec(["tasks", "update", taskId, "--clear-needs-human"])).toBe(0);
    expect(await reader.getTask(taskId)).not.toHaveProperty("needsHuman");

    // 7c. Approve a task an agent created over MCP
    const agentTask = await reader.saveTask({ projectId, title: "Agent idea", pendingApproval: true });
    expect(await exec(["tasks", "list", "-p", projectId, "--awaiting-approval"])).toBe(0);
    expect(await exec(["tasks", "show", agentTask.id])).toBe(0);
    expect(await exec(["tasks", "approve", agentTask.id])).toBe(0);
    expect(await reader.getTask(agentTask.id)).not.toHaveProperty("pendingApproval");
    // Approving again is a no-op
    expect(await exec(["tasks", "approve", agentTask.id])).toBe(0);
    expect(await exec(["tasks", "approve", "NOPE-404"])).not.toBe(0);
    await reader.deleteTask(agentTask.id);

    // 8. Link outside resources to the project
    for (const args of [
      ["projects", "link", "add", projectId, "https://github.com/acme/work", "-t", "repository"],
      [
        "projects",
        "link",
        "add",
        projectId,
        "https://acme.atlassian.net/browse/WRK",
        "-t",
        "issue_tracker",
        "-l",
        "Jira",
      ],
      ["projects", "link", "add", projectId, "https://figma.com/design/x", "-t", "design"],
      ["projects", "link", "edit", projectId, "1", "-l", "Code"],
      ["projects", "link", "remove", projectId, "3"],
      ["projects", "show", projectId],
    ]) {
      expect(await exec(args)).toBe(0);
    }
    expect((await reader.getProject(projectId))?.resources).toEqual([
      { type: "repository", label: "Code", url: "https://github.com/acme/work" },
      { type: "issue_tracker", label: "Jira", url: "https://acme.atlassian.net/browse/WRK" },
    ]);
    // Invalid links and positions fail without changing anything
    expect(await exec(["projects", "link", "add", projectId, "javascript:alert(1)"])).not.toBe(0);
    expect(await exec(["projects", "link", "remove", projectId, "5"])).not.toBe(0);
    expect((await reader.getProject(projectId))?.resources).toHaveLength(2);

    // 9. Complete task
    code = await exec(["tasks", "done", taskId]);
    expect(code).toBe(0);

    // 10. Delete task
    code = await exec(["tasks", "delete", taskId]);
    expect(code).toBe(0);

    // 11. Delete project
    code = await exec(["projects", "delete", projectId]);
    expect(code).toBe(0);
  });

  describe("explicit data directory that does not exist", () => {
    let missingDir: string;
    let stderr: string[];

    beforeEach(() => {
      missingDir = path.join(tempDir, "missing", "data");
      stderr = [];
      vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
        stderr.push(args.map(String).join(" "));
      });
      vi.spyOn(console, "log").mockImplementation(() => undefined);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    const execIn = (dir: string, args: string[]) => runCli(["node", "bitig", "--data-dir", dir, ...args]);

    it("fails read commands with a hint and does not create the directory", async () => {
      expect(await execIn(missingDir, ["projects", "list"])).toBe(1);

      const message = stderr.join("\n");
      expect(message).toContain(`Data directory does not exist: ${missingDir}`);
      expect(message).toContain("bitig init");
      await expect(fs.stat(missingDir)).rejects.toThrow();
    });

    it("is created by init, which then links the workspace", async () => {
      const workspace = path.join(tempDir, "workspace");
      await fs.mkdir(workspace);
      // init writes ./.bitig; point the working directory at a temp workspace.
      vi.spyOn(process, "cwd").mockReturnValue(workspace);

      expect(await execIn(missingDir, ["init", "--name", "Fresh Start"])).toBe(0);

      expect((await fs.stat(missingDir)).isDirectory()).toBe(true);
      expect((await fs.readdir(missingDir)).filter((e) => !e.startsWith("."))).toHaveLength(1);
      await expect(fs.stat(path.join(workspace, ".bitig"))).resolves.toBeDefined();
      expect(stderr).toContain(`Created data directory: ${missingDir}`);
    });

    it("still rejects a path that is a file", async () => {
      const filePath = path.join(tempDir, "not-a-dir");
      await fs.writeFile(filePath, "", "utf8");
      const workspace = path.join(tempDir, "workspace");
      await fs.mkdir(workspace);
      vi.spyOn(process, "cwd").mockReturnValue(workspace);

      expect(await execIn(filePath, ["init", "--name", "Nope"])).toBe(1);

      expect(stderr.join("\n")).toContain(`Data directory path is not a directory: ${filePath}`);
    });
  });
});
